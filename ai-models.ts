// The model providers of Home Assistant's AI integrations: one for each config entry with a key. A key goes from Home
// Assistant's file to one request. Nothing else here holds it.

import { readFile } from "node:fs/promises";
import {
	type Api,
	arr,
	type Context,
	constant,
	type FacetHost,
	type FacetSelf,
	invalid,
	type JsonValue,
	type Model,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	sleep,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	ProviderId,
	type ProviderTypeId,
	RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { loadProvider, makeThing, Things, thingIdFor, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { type AiEntry, aiEntries } from "./ai-entries.ts";
import { AI_KINDS } from "./ai-kinds.ts";
import { configEntriesPath } from "./config.ts";
import { messages } from "./messages.ts";
import { homeAssistantPlugin } from "./plugin.ts";

/** Home Assistant sends no event when an entry changes. */
const REFRESH_MS = 10_000;

/** The entries as the last read shows them, without their keys, and the auth of one request, read from the file. */
const AiEntries = homeAssistantPlugin.local("ai-entries", {
	version: 1,
	params: {},
	members: {
		entries: arr(obj({ thing: ProviderId, url: str(), models: arr(str()) })),
		auth: method(obj({ thing: ProviderId }), RequestAuth),
	},
});

/** One provider's models. */
const AiModels = homeAssistantPlugin.local("ai-models", {
	version: 1,
	params: { thing: ProviderId, provider: str() },
	members: { rows: ModelRows, definition: method(obj({ model: ModelId }), unknown()) },
});

/** The things made for entries, so that a later start can remove one whose entry is gone. */
const Made = homeAssistantPlugin.document("ai-made", {
	schema: obj({ things: arr(ProviderId) }),
	version: 1,
	initial: () => ({ things: [] }),
	persist: true,
	checkpointWhen: () => true,
});

const kindOf = (provider: string) => AI_KINDS.find((kind) => kind.provider === provider)!;

export function serveAiModels(host: FacetHost<PiRoamPrincipal>, facet: FacetSelf): void {
	host.serve(AiEntries, (_params, self) => {
		const things = self.get(Things, {});
		const made = self.document(Made);
		const entries = self.writable<{ thing: ProviderId; url: string; models: string[] }[]>([]);
		let failed = false;

		/** The entries in the file now, by thing. None when the file can't be read. A failure that lasts is logged once. */
		const read = async (ctx: Context): Promise<Map<ProviderId, AiEntry>> => {
			try {
				const found = aiEntries(await readFile(configEntriesPath(), "utf8"));
				failed = false;
				const pi = await things.pi({}, ctx);
				return new Map(found.map((entry) => [thingIdFor(pi, kindOf(entry.provider).Kind, entry.id), entry]));
			} catch (error) {
				if (!failed) reportError("home-assistant: reading the AI integrations", error, ctx);
				failed = true;
				return new Map();
			}
		};
		const show = (found: Map<ProviderId, AiEntry>) =>
			entries.set(
				Array.from(found, ([thing, { server }]) => ({
					thing,
					url: server?.url ?? "",
					models: [...(server?.models ?? [])],
				})),
			);
		const write = (list: ProviderId[], ctx: Context) =>
			self.tx(async (tx) => {
				(await tx.draft(made)).things = list;
			}, ctx);

		self.open(
			async (ctx) => show(await read(ctx)),
			() => {},
		);
		self.onLive(async (ctx) => {
			// What this run made. A provider that a person deletes returns at the next start, as the MCP server does.
			const seen = new Set<ProviderId>();
			for (;;) {
				const found = await read(ctx);
				show(found);
				for (const [thing, entry] of found) {
					if (seen.has(thing)) continue;
					// Written before the make: a stop between the two leaves no thing without a record.
					if (!made.value.things.includes(thing)) await write([...made.value.things, thing], ctx);
					await makeThing(
						things,
						kindOf(entry.provider).Kind,
						{
							workspace: await things.pi({}, ctx),
							name: `${entry.title.slice(0, 150)} (Home Assistant)`,
							input: {},
							by: { kind: "plugin", plugin: homeAssistantPlugin.name },
							key: entry.id,
						},
						ctx,
					);
					seen.add(thing);
				}
				for (const thing of made.value.things.filter((thing) => !found.has(thing))) {
					await things.remove({ thing }, ctx);
					await write(
						made.value.things.filter((other) => other !== thing),
						ctx,
					);
					seen.delete(thing);
				}
				await sleep(REFRESH_MS, ctx);
			}
		});
		return {
			entries: self.derive([entries], ([entries]) => entries),
			auth: async ({ thing }, ctx) => {
				const entry = (await read(ctx)).get(thing);
				if (entry === undefined)
					throw invalid("args", "home-assistant: Home Assistant has no key for this provider", {
						message: messages.message("aiGone"),
					});
				return {
					auth: {
						// The code of the request wants a key, also for a server that needs none.
						apiKey: entry.key ?? "none",
						...(entry.server === undefined ? {} : { baseUrl: ollamaApi(entry.server.url) }),
					},
					source: "Home Assistant",
				};
			},
		};
	});

	host.serve(AiModels, ({ thing, provider }, self) => {
		const { entries } = self.get(AiEntries, {});
		const models = self.writable<readonly Model<Api>[]>([]);
		const update = async () => {
			const entry = entries.value.find((entry) => entry.thing === thing);
			if (entry === undefined) models.set([]);
			else if (provider === "ollama") models.set(entry.models.map((model) => ollamaModel(model, entry.url)));
			else models.set((await loadProvider(provider))!.getModels());
		};
		self.open(update, () => {});
		self.on(entries, update);
		return {
			rows: modelRows(
				self,
				self.derive([models], ([models]) => models.map(modelInfo)),
			),
			definition: async ({ model }) => {
				const found = models.value.find(({ id }) => id === model);
				return found === undefined ? null : modelDefinition(found);
			},
		};
	});

	for (const { provider, name, Kind } of AI_KINDS) {
		const PromptCacheValue = homeAssistantPlugin.thingValue(Kind, `${provider}-prompt-cache`, {
			version: 1,
			schema: PromptCache,
			empty: DEFAULT_PROMPT_CACHE,
		});
		thingServer(host, Kind, {
			values: [PromptCacheValue],
			implement: ({ thing, self }) => {
				const file = self.get(AiEntries, {});
				const promptCache = PromptCacheValue.at(self, thing);
				return {
					info: self.derive(
						[file.entries],
						([entries]): ModelProviderInfo => ({
							providerType: provider as string as ProviderTypeId,
							providerName: name,
							method: "api_key",
							status: entries.some((entry) => entry.thing === thing) ? "signedIn" : "signInAgain",
							catalog: { kind: "listed" },
						}),
					),
					models: self.list("models", self.get(AiModels, { thing, provider }).rows).value,
					authorize: (_args, ctx) => file.auth({ thing }, ctx),
					signInAgain: async () => refuse(),
					modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
					refreshModels: async () => refuse(),
					promptCache: promptCache.value,
					setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				};
			},
		});
	}
	facet.contribute(
		ModelDefinitions,
		AI_KINDS.map(({ provider, Kind }) => ({
			kind: Kind.name,
			definition: async (thing, model, ctx) =>
				((await (await ctx.get(AiModels, { thing, provider })).definition({ model }, ctx)) ?? undefined) as
					| JsonValue
					| undefined,
		})),
	);
}

function refuse(): never {
	throw invalid("args", "home-assistant: the key is in Home Assistant", { message: messages.message("aiHint") });
}

const ollamaApi = (url: string) => `${url}/v1`;

/** Home Assistant's file names no limits. These are pi's defaults for a model of an unknown server. */
function ollamaModel(id: string, url: string): Model<Api> {
	return {
		id,
		name: id,
		api: "openai-completions",
		provider: "ollama",
		baseUrl: ollamaApi(url),
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 16_384,
	};
}
