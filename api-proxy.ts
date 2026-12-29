// Home Assistant's REST API for the agents' commands, on loopback and without a token. The plugin adds the token, so no
// agent needs it.

import { createServer, request as httpRequest, type Server } from "node:http";
import { request as httpsRequest } from "node:https";
import { endToEnd } from "./listener.ts";

const PREFIX = "/api/";

export type ApiProxyOptions = {
	/** The address of the API. It stands for `/api`. */
	readonly target: string;
	token(): string | undefined;
};

/** Makes the proxy. It does not listen yet. */
export function apiProxy({ target, token }: ApiProxyOptions): Server {
	const request = target.startsWith("https:") ? httpsRequest : httpRequest;
	const server = createServer((incoming, response) => {
		const refuse = (status: number, text: string) =>
			response.writeHead(status, { "content-type": "text/plain; charset=utf-8" }).end(`${text}\n`);
		// Parsed first: `/api/../x` is not below `/api/`.
		const url = URL.parse(incoming.url ?? "", "http://127.0.0.1");
		if (!url?.pathname.startsWith(PREFIX)) return refuse(404, `Only paths below ${PREFIX} are here.`);
		const secret = token();
		if (secret === undefined) return refuse(503, "The app has no token for Home Assistant.");
		const headers = endToEnd(incoming.rawHeaders, ["host", "authorization"]);
		const outgoing = request(`${target}/${url.pathname.slice(PREFIX.length)}${url.search}`, {
			method: incoming.method,
			headers: [...headers, "host", new URL(target).host, "authorization", `Bearer ${secret}`],
		});
		outgoing.on("response", (answer) => {
			response.writeHead(answer.statusCode!, answer.statusMessage, endToEnd(answer.rawHeaders));
			// Without this, the head of a stream waits for its first bytes.
			response.flushHeaders();
			answer.on("error", () => response.destroy());
			answer.pipe(response);
		});
		outgoing.on("error", () =>
			response.headersSent ? response.destroy() : refuse(502, "Home Assistant does not answer."),
		);
		response.on("close", () => outgoing.destroy());
		incoming.pipe(outgoing);
	});
	return server;
}
