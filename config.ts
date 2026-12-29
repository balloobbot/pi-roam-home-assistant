// The addresses inside a Home Assistant app. An environment variable overrides each one for a test without a Supervisor.

const env = (name: string, inApp: string) => process.env[name] || inApp;

/** The token of the app. The Supervisor puts it in the environment of the app. */
export const supervisorToken = () => process.env.SUPERVISOR_TOKEN || undefined;

export const apiUrl = () => env("HOME_ASSISTANT_API_URL", "http://supervisor/core/api");

export const mcpUrl = () => env("HOME_ASSISTANT_MCP_URL", "http://supervisor/core/api/mcp");

export const webSocketUrl = () => env("HOME_ASSISTANT_WEBSOCKET_URL", "ws://supervisor/core/websocket");

/** The only address that may connect to the ingress listener: the Supervisor's. */
export const ingressPeer = () => env("HOME_ASSISTANT_INGRESS_PEER", "172.30.32.2");

export const ingressPort = () => Number(env("HOME_ASSISTANT_INGRESS_PORT", "8099"));

/** Home Assistant's file of config entries. The app maps Home Assistant's config folder at `/homeassistant`. */
export const configEntriesPath = () =>
	env("HOME_ASSISTANT_CONFIG_ENTRIES", "/homeassistant/.storage/core.config_entries");
