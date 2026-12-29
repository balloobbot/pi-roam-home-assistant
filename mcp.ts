// Home Assistant's MCP server in Pi: one server at Global, signed in with the app's token.

import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { McpSignInSources } from "@earendil-works/pi-roam/v1/server/mcp";
import { mcpUrl, supervisorToken } from "./config.ts";
import { messages } from "./messages.ts";
import { homeAssistantPlugin } from "./plugin.ts";

const SOURCE = homeAssistantPlugin.name;

export function serveMcp(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, homeAssistantPlugin.id("mcp"), (self) => {
		const things = self.get(Things, {});
		self.contribute(McpSignInSources, [
			{
				source: SOURCE,
				maker: homeAssistantPlugin.name,
				label: messages.message("mcpSource"),
				signedOut: messages.message("mcpNoToken"),
				url: () => (supervisorToken() === undefined ? undefined : mcpUrl()),
				token: async () => supervisorToken(),
				// The token stays the same while the app runs.
				changes: self.writable(null),
				gone: async () => {},
			},
		]);
		self.onLive(async (ctx) => {
			await makeThing(
				things,
				McpServerKind,
				{
					workspace: await things.pi({}, ctx),
					// It names the tools: `mcp__home_assistant__…`.
					name: "Home Assistant",
					input: { transport: { kind: "http", url: mcpUrl() }, source: SOURCE },
					by: { kind: "plugin", plugin: homeAssistantPlugin.name },
					// With a key, a later start finds the server that is there and makes no second one.
					key: homeAssistantPlugin.id("mcp"),
				},
				ctx,
			);
		});
	});
}
