// Runs Pi Roam with this plugin behind the fake ingress, and opens it in a headless browser as each user.
//
//   SUPERVISOR_TOKEN=… node dev/e2e.mjs --roam <pi-roam.js> --dir <a folder for the Pi> --chromium <program>
//       [--home-assistant http://127.0.0.1:8130] [--host 192.168.1.74] [--prefix] [--screenshots <folder>]
//
// The token is one of an owner of that Home Assistant. A `--host` that is not localhost has no secure context, so the
// page then needs the plugin's fallbacks. The exit code is 1 when a check fails.

import { spawn } from "node:child_process";
import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";

const { values } = parseArgs({
	options: {
		roam: { type: "string" },
		dir: { type: "string" },
		chromium: { type: "string" },
		"home-assistant": { type: "string", default: "http://127.0.0.1:8130" },
		host: { type: "string", default: "127.0.0.1" },
		prefix: { type: "boolean", default: false },
		screenshots: { type: "string" },
	},
});
const INGRESS = 8811;
const LISTENER = 8812;
const ROAM = 8813;
const home = values["home-assistant"];
const base = `http://${values.host}:${INGRESS}`;
const name = `${values.host === "127.0.0.1" ? "localhost" : "plain-http"}${values.prefix ? "-prefix" : ""}`;

let failed = false;
function check(what, passed, detail) {
	console.log(`${passed ? "PASS" : "FAIL"} ${what}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
	failed ||= !passed;
}

const children = [];
function start(args, env) {
	const child = spawn(process.execPath, args, {
		env: { ...process.env, ...env },
		stdio: ["ignore", "ignore", "inherit"],
	});
	children.push(child);
}

/** Waits until `address` answers. */
async function answers(address) {
	for (let tries = 0; tries < 150; tries++) {
		if (await fetch(address).catch(() => undefined)) return;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	throw new Error(`No answer at ${address}`);
}

/** Counts the calls of each function that the page adds to `crypto` and `navigator`. */
function countFallbacks() {
	window.fallbacks = {};
	const define = Object.defineProperty;
	const counted = (key, run) => {
		window.fallbacks[key] = 0;
		return (...args) => {
			window.fallbacks[key]++;
			return run(...args);
		};
	};
	Object.defineProperty = (target, key, descriptor) => {
		if (target === crypto || target === navigator) {
			const { value } = descriptor;
			if (typeof value === "function") descriptor.value = counted(key, value);
			else for (const each of Object.keys(value)) value[each] = counted(`${key}.${each}`, value[each]);
		}
		return define(target, key, descriptor);
	};
}

/** Opens the outer page as `user` in a browser of their own. */
async function open(browser, user) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	await context.addInitScript(countFallbacks);
	const page = await context.newPage();
	const problems = [];
	page.on("pageerror", (error) => problems.push(String(error)));
	page.on("response", (response) => {
		if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
	});
	await page.goto(`${base}/fake-home-assistant?user=${user}`);
	const frame = page.frames()[1];
	const shown = (text) =>
		page
			.frames()[1]
			.getByText(text)
			.first()
			.waitFor({ timeout: 20_000 })
			.then(
				() => true,
				() => false,
			);
	const shot = async (step) => {
		if (values.screenshots !== undefined)
			await page.screenshot({ path: join(values.screenshots, `${name}-${step}.png`) });
	};
	return { page, frame, problems, shown, shot };
}

let browser;
try {
	await mkdir(join(values.dir, "plugins"), { recursive: true });
	if (values.screenshots !== undefined) await mkdir(values.screenshots, { recursive: true });
	const link = join(values.dir, "plugins/home-assistant");
	await rm(link, { force: true });
	await symlink(fileURLToPath(new URL("..", import.meta.url)), link);

	const socket = `${home.replace("http", "ws")}/api/websocket`;
	const prefix = values.prefix ? ["--prefix"] : [];
	start(
		[
			fileURLToPath(new URL("fake-ingress.mjs", import.meta.url)),
			...["--port", INGRESS, "--target", LISTENER, "--host", values.host, ...prefix].map(String),
		],
		{ HOME_ASSISTANT_WEBSOCKET_URL: socket },
	);
	await answers(`${base}/fake-home-assistant`);
	start([values.roam, "server", "--dir", values.dir, "--port", String(ROAM)], {
		HOME_ASSISTANT_API_URL: `${home}/api`,
		HOME_ASSISTANT_MCP_URL: `${home}/api/mcp`,
		HOME_ASSISTANT_WEBSOCKET_URL: `ws://${values.host}:${INGRESS}/core/websocket`,
		HOME_ASSISTANT_INGRESS_PEER: "127.0.0.1",
		HOME_ASSISTANT_INGRESS_PORT: String(LISTENER),
	});
	await answers(`http://127.0.0.1:${LISTENER}/`);
	browser = await chromium.launch({ executablePath: values.chromium });

	const owner = await open(browser, "owner");
	const signedIn = await owner.shown("Coding");
	check("the owner is signed in", signedIn);
	await owner.shot("owner");
	if (signedIn) {
		await owner.frame.locator('a[href*="modal=pi.chrome.me"]').click();
		check("the owner is the Pi's owner", await owner.shown("Owner"));
		await owner.shot("owner-profile");
		// Without a model, the home app does not open the coding app. Its address does.
		const app = await owner.page.locator("iframe").getAttribute("src");
		await owner.frame.evaluate((app) => location.assign(`${app}-/coding?app=pi.coding.app`), app);
		await owner.frame.getByRole("button", { name: "Show all things" }).click();
		await owner.frame.getByText("Home Assistant", { exact: true }).first().click();
		check("the MCP server is connected", await owner.shown(/Connected · \d+ tools/));
		await owner.shot("owner-mcp");
	}
	const secure = await owner.frame.evaluate(() => isSecureContext);
	// The page's own calls: read before the next check adds one.
	const calls = await owner.frame.evaluate(() => window.fallbacks);
	const digest = await owner.frame.evaluate(async () => {
		const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc"));
		return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
	});
	check(
		`the fallbacks are there only without a secure context (secure: ${secure})`,
		secure !== "subtle.digest" in calls,
		calls,
	);
	check("SHA-256 of abc", digest === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", digest);
	check("the owner's page has no errors", owner.problems.length === 0, owner.problems.slice(0, 10));

	const admin = await open(browser, "admin");
	const welcomed = await admin.shown("Welcome, Ada Admin");
	check("another admin is a person of their own", welcomed);
	await admin.shot("admin");
	check("the admin's page has no errors", admin.problems.length === 0, admin.problems.slice(0, 10));

	await owner.page.goto(`${base}/fake-home-assistant?user=admin`);
	check("another user in the owner's browser gets their own person", await owner.shown("Welcome, Ada Admin"));

	if (welcomed) {
		await admin.frame.locator('a[href*="modal=pi.chrome.me"]').click();
		const again = admin.page.waitForEvent("framenavigated", {
			predicate: (frame) => frame.url().includes("/sign-in/home-assistant/"),
		});
		await admin.frame.getByText("Sign out", { exact: true }).click();
		check(
			"a page that signs out signs in again",
			(await again.then(
				() => true,
				() => false,
			)) && (await admin.shown("Welcome, Ada Admin")),
		);
	}

	const user = await open(browser, "user");
	check("a user who is no admin is refused", await user.shown("Only administrators of Home Assistant can use Pi."));
	await user.shot("user");
} finally {
	await browser?.close();
	for (const child of children) {
		child.kill();
		if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
	}
}
process.exitCode = failed ? 1 : 0;
