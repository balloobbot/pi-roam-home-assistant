import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveIngress } from "./ingress.ts";
import { serveMcp } from "./mcp.ts";

export default defineFacet((host) => {
	serveIngress(host);
	serveMcp(host);
});
