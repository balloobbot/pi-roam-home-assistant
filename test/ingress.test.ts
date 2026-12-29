// The whole path on Pi Roam's real server: a request to the ingress listener, as the Supervisor sends it, to the person
// that Pi Roam signs in.

import assert from "node:assert/strict";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, type TestServer, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { WebSocket } from "ws";
import { type FakeHomeAssistant, fakeHomeAssistant, haUser } from "./fake-home-assistant.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOKEN = "test-token";
const OLGA = haUser("u-olga", "Olga", "owner");
const ADA = haUser("u-ada", "Ada", "admin");
const BOB = haUser("u-bob", "Bob", "user");

let ha: FakeHomeAssistant;
let t: TestServer;
let port: number;
let plugin: string;

before(async () => {
	ha = await fakeHomeAssistant(TOKEN);
	ha.users = [OLGA, ADA, BOB];
	port = await freePort();
	process.env.SUPERVISOR_TOKEN = TOKEN;
	process.env.HOME_ASSISTANT_WEBSOCKET_URL = ha.url;
	process.env.HOME_ASSISTANT_MCP_URL = "http://127.0.0.1:9/";
	process.env.HOME_ASSISTANT_INGRESS_PEER = "127.0.0.1";
	process.env.HOME_ASSISTANT_INGRESS_PORT = String(port);
	process.env.HOME_ASSISTANT_API_PROXY_PORT = "0";
	// Pi Roam refuses its own `v1/server/*` files when it lies in the plugin's node_modules. A Pi lies elsewhere.
	plugin = await mkdtemp(join(tmpdir(), "pi-roam-home-assistant-"));
	await cp(ROOT, plugin, {
		recursive: true,
		filter: (path) => ![".git", "node_modules", "test", "dev"].includes(basename(path)),
	});
	t = await testServer({ plugins: [plugin] }, context);
	// The listener opens once its object is live, after the server's start.
	while ((await fetch(`http://127.0.0.1:${port}/`).catch(() => undefined)) === undefined) {
		assert.deepEqual(t.errors, []);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
});

after(async () => {
	await t?.close(context);
	ha?.close();
	await rm(plugin, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	server.close();
	await once(server, "close");
	return port;
}

type User = ReturnType<typeof haUser>;

/** The headers that ingress adds for `user`. */
function ingress(user: User): Record<string, string> {
	return {
		"x-remote-user-id": user.id,
		"x-remote-user-groups": user.group_ids.join(","),
		"x-forwarded-for": "192.0.2.1",
		"x-forwarded-host": "home.example",
		"x-forwarded-proto": "https",
	};
}

const call = (path: string, user: User, init: { method?: string; headers?: Record<string, string> } = {}) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...ingress(user), ...init.headers } });

const ROUTE = "/_pi-roam/sign-in/home-assistant/";

async function tokenOf(user: User): Promise<string> {
	const response = await call(ROUTE, user, { method: "POST" });
	assert.equal(response.status, 200);
	return ((await response.json()) as { token: string }).token;
}

/** The person that `token` signs in, as Pi Roam's own store says it. */
async function personOf(token: string): Promise<string | undefined> {
	const principal = await (await t.host.get(SignIns, {}, context)).verify(token, context);
	return principal?.kind === "person" ? principal.person : undefined;
}

/** The status of `token` on a request of `user`: 204 or 200 when it signs them in, 401 when Pi Roam refuses it. */
const signedIn = async (token: string, user: User) =>
	(await call("/_pi-roam/signed-in", user, { headers: { authorization: `Bearer ${token}` } })).ok;

const personNamed = async (name: string) =>
	(await (await thingsStore(t.host, context)).persons(context)).find((person) => person.name === name)?.person;

describe("signing in", () => {
	it("signs the Home Assistant owner in as the Pi's owner", async () => {
		assert.equal(await personOf(await tokenOf(OLGA)), (await owner(t, context)).person);
		assert.equal(await personNamed("Olga"), undefined, "the owner gets no second person");
	});

	it("signs another admin in as a person of their own", async () => {
		const ada = await personNamed("Ada");
		assert.ok(ada !== undefined);
		assert.equal(await personOf(await tokenOf(ADA)), ada);
	});

	it("refuses a user who is not an admin, and makes no person", async () => {
		for (const path of ["/", ROUTE]) assert.equal((await call(path, BOB)).status, 403, path);
		assert.equal(await personNamed("Bob"), undefined);
	});

	it("refuses a user whom ingress no longer names an admin", async () => {
		assert.equal((await call("/", { ...ADA, group_ids: ["system-users"] })).status, 403);
	});

	it("honours a token only under the user it was made for", async () => {
		const olga = await tokenOf(OLGA);
		const ada = await tokenOf(ADA);
		assert.equal(await signedIn(olga, OLGA), true);
		assert.equal(await signedIn(ada, ADA), true);
		assert.equal(await signedIn(olga, ADA), false);
		assert.equal(await signedIn(ada, OLGA), false);
	});

	it("reads the users once for a user it does not know, and signs them in", async () => {
		const cy = haUser("u-cy", "Cy", "admin");
		ha.users = [...ha.users, cy];
		const reads = ha.reads;
		const tokens = await Promise.all([tokenOf(cy), tokenOf(cy)]);
		assert.equal(ha.reads, reads + 1);
		assert.equal(await personOf(tokens[0]), await personNamed("Cy"));
	});

	it("ends the sign-ins of an admin who lost their rights", async () => {
		const dee = haUser("u-dee", "Dee", "admin");
		ha.users = [...ha.users, dee];
		const token = await tokenOf(dee);
		const demoted = haUser("u-dee", "Dee", "user");
		ha.users = ha.users.map((user) => (user.id === dee.id ? demoted : user));
		assert.equal((await call("/", demoted)).status, 403);
		assert.equal(await personOf(token), undefined);
	});
});

describe("the listener", () => {
	it("refuses a request that names no user or no address", async () => {
		const url = `http://127.0.0.1:${port}/`;
		assert.equal((await fetch(url)).status, 403);
		assert.equal((await fetch(url, { headers: { "x-remote-user-id": OLGA.id } })).status, 400);
	});

	it("carries the page's link, with its subprotocol", async () => {
		const token = await tokenOf(ADA);
		const open = (user: User) => {
			const headers = { ...ingress(user), origin: "https://home.example" };
			return new WebSocket(`ws://127.0.0.1:${port}/chord`, ["pi-roam", `pi.token.${token}`], { headers });
		};
		const link = open(ADA);
		await once(link, "open");
		assert.equal(link.protocol, "pi-roam");
		link.close();
		const refused = open(OLGA);
		await assert.rejects(once(refused, "open"), /Unexpected server response: 401/);
	});

	it("sends a request body on as it comes", async () => {
		// Pi Roam reads the body before it refuses the unknown link: the answer shows that the whole body arrived.
		const body = JSON.stringify({ token: "x".repeat(500), name: "Eve" });
		const outgoing = request({
			port,
			method: "POST",
			path: "/_pi-roam/invite/",
			headers: { ...ingress(ADA), "content-type": "application/json", origin: "https://home.example" },
		});
		outgoing.write(body.slice(0, 100));
		setTimeout(() => outgoing.end(body.slice(100)), 50);
		const [answer] = await once(outgoing, "response");
		let text = "";
		for await (const chunk of answer) text += chunk;
		assert.match(text, /refused|invalid/);
	});
});

it("makes one Home Assistant MCP server at Global, signed in with the app's token", async () => {
	const store = await thingsStore(t.host, context);
	const id = thingIdFor(store.pi, McpServerKind, "home-assistant.mcp");
	let thing = await store.thing(id, context);
	for (; thing === undefined; thing = await store.thing(id, context))
		await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(thing.name, "Home Assistant");
});
