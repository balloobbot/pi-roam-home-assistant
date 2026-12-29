// The addresses inside a Home Assistant app. An environment variable overrides each one for a test without a Supervisor.

import { readFileSync } from "node:fs";

const env = (name: string, inApp: string) => process.env[name] || inApp;

/**
 * The token of the app, from the file that `SUPERVISOR_TOKEN_FILE` names. The agents' commands get Pi Roam's environment,
 * so an app must not have the token there. Without that variable, it is `SUPERVISOR_TOKEN`.
 */
export function supervisorToken(): string | undefined {
	const file = process.env.SUPERVISOR_TOKEN_FILE;
	if (!file) return process.env.SUPERVISOR_TOKEN || undefined;
	try {
		return readFileSync(file, "utf8").trim() || undefined;
	} catch {
		return undefined;
	}
}

export const apiUrl = () => env("HOME_ASSISTANT_API_URL", "http://supervisor/core/api");

export const mcpUrl = () => env("HOME_ASSISTANT_MCP_URL", "http://supervisor/core/api/mcp");

export const webSocketUrl = () => env("HOME_ASSISTANT_WEBSOCKET_URL", "ws://supervisor/core/websocket");

/** The only address that may connect to the ingress listener: the Supervisor's. */
export const ingressPeer = () => env("HOME_ASSISTANT_INGRESS_PEER", "172.30.32.2");

export const ingressPort = () => Number(env("HOME_ASSISTANT_INGRESS_PORT", "8099"));

/** The port on loopback where the agents' commands reach Home Assistant's REST API. */
export const apiProxyPort = () => Number(env("HOME_ASSISTANT_API_PROXY_PORT", "8098"));

/** Home Assistant's file of config entries. The app maps Home Assistant's config folder at `/homeassistant`. */
export const configEntriesPath = () =>
	env("HOME_ASSISTANT_CONFIG_ENTRIES", "/homeassistant/.storage/core.config_entries");
