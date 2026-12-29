import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveAiModels } from "./ai-models.ts";
import { serveIngress } from "./ingress.ts";
import { serveMcp } from "./mcp.ts";

export default defineFacet((host, self) => {
	serveIngress(host);
	serveMcp(host);
	serveAiModels(host, self);
});
