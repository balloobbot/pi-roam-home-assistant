// The model providers on Pi Roam's real server, with a storage file that changes.

import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { thingIdFor } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	modelProviderCases,
	owner,
	Place,
	person,
	TEST_PLACES,
	type TestServer,
	type TestThings,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AI_KINDS } from "../ai-kinds.ts";

const FIXTURE = await readFile(new URL("config-entries.json", import.meta.url), "utf8");
const BY = { kind: "plugin", plugin: ids.plugin("test.maker") } as const;
const SESSION = ids.session("s1");

let folder: string;
let storage: string;
let t: TestServer;
let store: TestThings;

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "pi-roam-home-assistant-"));
	storage = join(folder, "config_entries");
	await writeFile(storage, FIXTURE);
	process.env.HOME_ASSISTANT_CONFIG_ENTRIES = storage;
	// Any free port: nothing here uses ingress.
	process.env.HOME_ASSISTANT_INGRESS_PORT = "0";
	process.env.HOME_ASSISTANT_API_PROXY_PORT = "0";
	const plugin = join(folder, "plugin");
	// Pi Roam refuses its own `v1/server/*` files when it lies in the plugin's node_modules. A Pi lies elsewhere.
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (path) => ![".git", "node_modules", "test", "dev"].includes(basename(path)),
	});
	t = await testServer({ plugins: [plugin, TEST_PLACES] }, context);
	store = await thingsStore(t.host, context);
});

after(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const kindOf = (provider: string) => AI_KINDS.find((kind) => kind.provider === provider)!.Kind;

const thingOf = (provider: string, entry: string) => thingIdFor(store.pi, kindOf(provider), entry);

const nameOf = async (provider: string, entry: string) => (await store.thing(thingOf(provider, entry), context))?.name;

async function eventually(done: () => Promise<boolean>): Promise<void> {
	for (const end = Date.now() + 30_000; !(await done()); await new Promise((resolve) => setTimeout(resolve, 100)))
		assert.ok(Date.now() < end, "it did not happen in time");
}

/** A place where the agents of `SESSION` work. */
const place = async () => {
	const workspace = await store.makeWorkspace(
		{ kind: Place.name, workspace: store.pi, name: "place", input: {}, by: BY },
		context,
	);
	await store.setRole(
		{ workspace, party: { kind: "agent", session: SESSION }, role: "editor", source: BY, by: BY },
		context,
	);
	return workspace;
};

/** The auth that an agent gets for a request, and the models it sees. */
const asAgent = async (provider: string, entry: string) => {
	const workspace = await place();
	return t.host.root(
		async (ctx) => {
			const ref = await ctx.get(kindOf(provider).contract, { workspace, thing: thingOf(provider, entry) });
			const models = await ref.models.watch(ctx);
			const seen = models.value.rows.map(({ model }) => model as string);
			await models.stop();
			return { auth: (await ref.authorize!({}, ctx)).auth, models: seen };
		},
		context,
		{ principal: { kind: "worker", session: SESSION } },
	);
};

modelProviderCases("home-assistant.openai", async () => {
	await eventually(async () => (await nameOf("openai", "openai")) !== undefined);
	return {
		host: t.host,
		Kind: kindOf("openai"),
		workspace: await place(),
		provider: thingOf("openai", "openai"),
		maker: await owner(t, context),
		reader: await person(t, { name: "Bob", in: [store.pi], role: "viewer" }, context),
		outsider: await person(t, { name: "Carl" }, context),
		agent: { kind: "worker", session: SESSION },
	};
});

it("makes a provider for each entry with a key, named for Home Assistant", async () => {
	await eventually(async () => (await nameOf("ollama", "ollama")) !== undefined);
	assert.equal(await nameOf("openai", "openai"), "ChatGPT (Home Assistant)");
	assert.equal(await nameOf("openai", "openai-2"), "ChatGPT (Home Assistant)");
	assert.equal(await nameOf("anthropic", "anthropic"), "Claude (Home Assistant)");
	assert.equal(await nameOf("openrouter", "openrouter"), "OpenRouter (Home Assistant)");
	assert.equal(await nameOf("openai", "openai-disabled"), undefined);
	assert.equal(await nameOf("anthropic", "anthropic-no-key"), undefined);
});

it("gives a request the key of its own entry", async () => {
	for (const [provider, entry, key] of [
		["openai", "openai", "fake-openai"],
		["openai", "openai-2", "fake-openai-2"],
		["anthropic", "anthropic", "fake-anthropic"],
		["google", "google", "fake-google"],
		["openrouter", "openrouter", "fake-openrouter"],
	] as const) {
		const { auth, models } = await asAgent(provider, entry);
		assert.deepEqual(auth, { apiKey: key });
		assert.ok(models.length > 0, `${provider} has models`);
	}
});

it("gives Ollama's address and models", async () => {
	assert.deepEqual(await asAgent("ollama", "ollama"), {
		auth: { apiKey: "none", baseUrl: "http://ollama.example:11434/v1" },
		models: ["gemma3", "qwen3:8b"],
	});
});

it("follows the file: a new key at the next request, then added, removed and unreadable entries", async () => {
	const file = JSON.parse(FIXTURE);
	const entry = (id: string) => file.data.entries.find((one: { entry_id?: string } | null) => one?.entry_id === id);
	entry("openai").data.api_key = "fake-new";
	entry("openai-disabled").disabled_by = null;
	entry("google").disabled_by = "user";
	await writeFile(storage, JSON.stringify(file));
	assert.equal((await asAgent("openai", "openai")).auth.apiKey, "fake-new");
	await eventually(async () => (await nameOf("google", "google")) === undefined);
	assert.equal(await nameOf("openai", "openai-disabled"), "Off (Home Assistant)");

	await rm(storage);
	await eventually(async () => (await nameOf("openai", "openai")) === undefined);
	await writeFile(storage, FIXTURE);
	await eventually(async () => (await nameOf("google", "google")) !== undefined);
	assert.ok(!JSON.stringify(t.errors.map(String)).includes("fake-"));
});
