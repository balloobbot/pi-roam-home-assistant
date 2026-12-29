import { homeAssistantPlugin } from "./plugin.ts";

export const messages = homeAssistantPlugin.messages({
	en: {
		signIn: "Home Assistant",
		mcpSource: "Home Assistant",
		mcpNoToken: "Pi has no Home Assistant token. Pi must run as a Home Assistant app.",
		aiKind: (provider: string) => `${provider} from Home Assistant`,
		aiStatus: "Key from Home Assistant",
		aiGone: "Home Assistant has no key for this provider now.",
		aiSource: "Key",
		aiSourceValue: "Home Assistant",
		aiHint: "To change the key, open Settings > Devices & services in Home Assistant.",
	},
});
