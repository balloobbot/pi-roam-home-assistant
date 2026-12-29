// The agents' prompt: how a command calls Home Assistant's REST API.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { apiUrl } from "./config.ts";
import { homeAssistantPlugin } from "./plugin.ts";

const instruction = () => `This Pi runs as a Home Assistant app. To control the home, prefer the tools of the \
\`mcp__home_assistant\` namespace. For what they do not cover, call Home Assistant's REST API from a command on This \
device. The token is in the environment. Never print it:
curl -s -H "Authorization: Bearer $SUPERVISOR_TOKEN" ${apiUrl()}/states`;

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: homeAssistantPlugin.id("agent"),
			sections: [section("home-assistant", instruction)],
		}),
	]);
});
