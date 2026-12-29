import { homeAssistantPlugin } from "./plugin.ts";

export const messages = homeAssistantPlugin.messages({
	en: {
		signIn: "Home Assistant",
		mcpSource: "Home Assistant",
		mcpNoToken: "Pi has no Home Assistant token. Pi must run as a Home Assistant app.",
	},
});
