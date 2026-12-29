// The agents' prompt: how a script calls Home Assistant's MCP tools, and a command its REST API. Also the code of the
// requests to the models whose key is in Home Assistant.

import { contribute, defineFacet, type Provider, withTicks } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { defineExtension, loadProvider, openAICompletionsApi, section } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type Holding,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AI_KINDS } from "./ai-kinds.ts";
import { apiProxyPort } from "./config.ts";
import { homeAssistantPlugin } from "./plugin.ts";

/** The name of our MCP server. It names the namespace `mcp__Home_Assistant`. */
const SERVER = "Home Assistant";

/**
 * A tool of the server "Home Assistant" for the prompt's example, from the list the server gives: the names differ between
 * versions of Home Assistant. A model may run the example as it is. So it must only read, and it takes no arguments.
 */
function exampleTool(holding: Holding | undefined | null): string | undefined {
	const servers = (holding?.things.get(McpServerKind.name) ?? []) as unknown as readonly HeldThing<
		typeof McpServerKind
	>[];
	// Its alias names the namespace. Of two servers with one alias, the nearest has the plain name.
	const server = servers.findLast(({ ref }) => (withTicks(ref, "read")?.alias.value || ref.name.value) === SERVER);
	const use = withTicks(server?.ref, "use");
	return use?.tools.value.find(({ name }) => {
		const { properties } = (use.inputSchemas.value[name] ?? {}) as { properties?: object };
		return /(^|_)(get|list)/i.test(name) && properties !== undefined && Object.keys(properties).length === 0;
	})?.name;
}

// The example returns the whole result, because the shape of a tool's result depends on the tool.
const instruction = (
	tool: string | undefined,
) => `This Pi runs as a Home Assistant app. Use Home Assistant through its \
MCP server first. Its tools are in the namespace \`mcp__Home_Assistant\`. You cannot call them directly, and the \
namespace is not a tool. Call the tool \`codemode\` with a script as its \`code\`. Do not wrap the script in a function.
1. This \`code\` lists the tools. \`api("<tool name>")\` shows the arguments of one tool:
return await api("mcp__Home_Assistant");
2. This \`code\` calls one tool and returns its result. \
${tool === undefined ? "Replace `TOOL` with a name from the list, and give its arguments" : `The tool \`${tool}\` is an example`}:
return await tools.mcp__Home_Assistant__${tool ?? "TOOL"}({});
Only for what these tools lack, call the REST API with \`bash\` on This device. It needs no token:
curl -s http://127.0.0.1:${apiProxyPort()}/api/states/sun.sun`;

/** pi-ai has no Ollama provider. Ollama speaks OpenAI's API. The server gives the models and the auth. */
const ollama = (): Provider => ({
	...openAICompletionsApi(),
	id: "ollama",
	name: "Ollama",
	auth: { apiKey: { name: "API key", resolve: async () => undefined } },
	getModels: () => [],
});

export default defineFacet((host, self) => {
	for (const { Kind } of AI_KINDS) thingHarness(self, Kind);
	self.contribute(
		ModelProviderCode,
		AI_KINDS.map(({ provider, Kind }) => ({
			kind: Kind.name,
			load: async () => (provider === "ollama" ? ollama() : (await loadProvider(provider))!),
		})),
	);
	contribute(host, homeAssistantPlugin.id("prompt"), (part) => {
		const held = part.registry(HeldThings);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: homeAssistantPlugin.id("agent"),
				sections: [section("home-assistant", () => instruction(exampleTool(held.value)))],
			}),
		]);
	});
});
