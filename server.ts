import { once } from "node:events";
import { contribute, defineFacet, untilAborted } from "@earendil-works/pi-roam/v1";
import { serveAiModels } from "./ai-models.ts";
import { apiProxy } from "./api-proxy.ts";
import { apiProxyPort, apiUrl, supervisorToken } from "./config.ts";
import { serveIngress } from "./ingress.ts";
import { serveMcp } from "./mcp.ts";
import { homeAssistantPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	serveIngress(host);
	serveMcp(host);
	serveAiModels(host, self);
	contribute(host, homeAssistantPlugin.id("api-proxy"), (self) => {
		self.onLive(async (ctx) => {
			const server = apiProxy({ target: apiUrl(), token: supervisorToken });
			// A port in use fails here. Chord reports it and calls this routine again after a pause.
			server.listen(apiProxyPort(), "127.0.0.1");
			await once(server, "listening");
			try {
				await untilAborted(ctx);
			} finally {
				server.close();
				server.closeAllConnections();
			}
		});
	});
});
