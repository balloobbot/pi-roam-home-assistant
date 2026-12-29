// The agents' prompt: how a script calls Home Assistant's MCP tools, and a command its REST API. Also the code of the
// requests to the models whose key is in Home Assistant.

import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { defineExtension, loadProvider, openAICompletionsApi, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AI_KINDS } from "./ai-kinds.ts";
import { apiUrl } from "./config.ts";
import { homeAssistantPlugin } from "./plugin.ts";

// The example returns the whole result, because the shape of a tool's result depends on the tool.
const instruction = () => `This Pi runs as a Home Assistant app. Use Home Assistant through its MCP server first. \
Its tools are in the namespace \`mcp__Home_Assistant\`. You cannot call them directly, and the namespace is not a \
tool. Call the tool \`codemode\` with a script as its \`code\`. Do not wrap the script in a function.
1. This \`code\` lists the tools. \`api("<tool name>")\` shows the arguments of one tool:
return await api("mcp__Home_Assistant");
2. This \`code\` calls one tool and returns its result. The tool \`search__search\` is an example:
return await tools.mcp__Home_Assistant__search__search({ query: "kitchen" });
Only for what these tools lack, call the REST API with \`bash\` on This device. The token is in the environment. \
Never print it:
curl -s -H "Authorization: Bearer $SUPERVISOR_TOKEN" ${apiUrl()}/states/sun.sun`;

/** pi-ai has no Ollama provider. Ollama speaks OpenAI's API. The server gives the models and the auth. */
const ollama = (): Provider => ({
	...openAICompletionsApi(),
	id: "ollama",
	name: "Ollama",
	auth: { apiKey: { name: "API key", resolve: async () => undefined } },
	getModels: () => [],
});

export default defineFacet((_host, self) => {
	for (const { Kind } of AI_KINDS) thingHarness(self, Kind);
	self.contribute(
		ModelProviderCode,
		AI_KINDS.map(({ provider, Kind }) => ({
			kind: Kind.name,
			load: async () => (provider === "ollama" ? ollama() : (await loadProvider(provider))!),
		})),
	);
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: homeAssistantPlugin.id("agent"),
			sections: [section("home-assistant", instruction)],
		}),
	]);
});
