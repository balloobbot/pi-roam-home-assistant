// The agents' prompt: how a command calls Home Assistant's REST API. Also the code of the requests to the models whose
// key is in Home Assistant.

import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { defineExtension, loadProvider, openAICompletionsApi, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AI_KINDS } from "./ai-kinds.ts";
import { apiUrl } from "./config.ts";
import { homeAssistantPlugin } from "./plugin.ts";

const instruction = () => `This Pi runs as a Home Assistant app. To control the home, prefer the tools of the \
\`mcp__home_assistant\` namespace. For what they do not cover, call Home Assistant's REST API from a command on This \
device. The token is in the environment. Never print it:
curl -s -H "Authorization: Bearer $SUPERVISOR_TOKEN" ${apiUrl()}/states`;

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
