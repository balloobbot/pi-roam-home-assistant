// The ingress listener. It takes the requests of Home Assistant's ingress and forwards them to Pi Roam on loopback with
// the marks of the user behind each one. Pi Roam admits a forwarded request only on loopback, so ingress can't reach it
// directly.

import { type ClientRequest, createServer, type IncomingMessage, request, type Server } from "node:http";
import type { Duplex } from "node:stream";
import type { Entrance, IngressMark } from "./mark.ts";
import type { HomeAssistantUser } from "./users.ts";

export type IngressOptions = {
	/** The one remote address that may connect. */
	readonly peer: string;
	readonly mark: IngressMark;
	/** Pi Roam's port on loopback (`undefined`: it does not listen yet). */
	port(): number | undefined;
	/** The user, when they may use Pi. It fails while Home Assistant's users can't be read. */
	admit(id: string, groups: readonly string[] | undefined): Promise<HomeAssistantUser | undefined>;
};

/** Why a request goes no further: the status and the text for the person. */
type Refusal = { readonly status: number; readonly text: string };

const NOT_INGRESS: Refusal = { status: 403, text: "Only Home Assistant's ingress may connect here." };
const NO_USER: Refusal = { status: 403, text: "Home Assistant named no user." };
const NOT_ADMIN: Refusal = { status: 403, text: "Only administrators of Home Assistant can use Pi." };
const NO_ORIGIN: Refusal = { status: 400, text: "Home Assistant named no address for this request." };
const NO_USERS: Refusal = { status: 503, text: "Pi can't read the users of Home Assistant. Try again." };
const STARTING: Refusal = { status: 503, text: "Pi is starting. Try again." };
const NO_ANSWER: Refusal = { status: 502, text: "Pi does not answer. Try again." };

export type IngressListener = { readonly server: Server; close(): Promise<void> };

/** Makes the listener. It does not listen yet. */
export function ingressListener(options: IngressOptions): IngressListener {
	/** Opens the request to Pi Roam for `incoming`, or says why not. The caller sends the body. */
	const forward = async (incoming: IncomingMessage, upgrade: boolean): Promise<ClientRequest | Refusal> => {
		if (incoming.socket.remoteAddress !== options.peer) return NOT_INGRESS;
		const id = one(incoming, "x-remote-user-id");
		if (id === undefined) return NO_USER;
		const entrance = entranceOf(incoming);
		if (entrance === undefined) return NO_ORIGIN;
		const groups = one(incoming, "x-remote-user-groups")?.split(",");
		const user = await options.admit(id, groups).catch(() => NO_USERS);
		if (user === undefined) return NOT_ADMIN;
		if ("status" in user) return user;
		const port = options.port();
		if (port === undefined) return STARTING;
		const headers = options.mark.headers(incoming.rawHeaders, `127.0.0.1:${port}`, entrance, user);
		if (upgrade) headers.push("connection", "Upgrade", "upgrade", incoming.headers.upgrade ?? "");
		return request({ host: "127.0.0.1", port, method: incoming.method, path: incoming.url, headers });
	};

	const server = createServer(async (incoming, response) => {
		const refuse = ({ status, text }: Refusal) =>
			response
				.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
				.end(text);
		const outgoing = await forward(incoming, false);
		if ("status" in outgoing) return refuse(outgoing);
		outgoing.on("response", (answer) => {
			response.writeHead(answer.statusCode!, answer.statusMessage, endToEnd(answer.rawHeaders));
			// Without this, the head of a stream waits for its first bytes.
			response.flushHeaders();
			answer.on("error", () => response.destroy());
			answer.pipe(response);
		});
		outgoing.on("error", () => (response.headersSent ? response.destroy() : refuse(NO_ANSWER)));
		response.on("close", () => outgoing.destroy());
		incoming.pipe(outgoing);
	});
	// An upload may take longer than Node's five minutes.
	server.requestTimeout = 0;

	// Node's server forgets a socket once it is upgraded.
	const upgraded = new Set<Duplex>();
	server.on("upgrade", async (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
		upgraded.add(socket);
		socket.on("close", () => upgraded.delete(socket));
		socket.on("error", () => socket.destroy());
		const refuse = ({ status, text }: Refusal) =>
			socket.end(`HTTP/1.1 ${status} Refused\r\nconnection: close\r\n\r\n${text}`);
		const outgoing = await forward(incoming, true);
		if ("status" in outgoing) return refuse(outgoing);
		outgoing.on("upgrade", (answer, upstream, upstreamHead) => {
			socket.write(headOf(answer, answer.rawHeaders));
			socket.write(upstreamHead);
			upstream.write(head);
			upstream.on("error", () => socket.destroy());
			upstream.on("close", () => socket.destroy());
			socket.on("close", () => upstream.destroy());
			socket.pipe(upstream).pipe(socket);
		});
		// Pi Roam refused the upgrade: its answer, then the end.
		outgoing.on("response", (answer) => {
			socket.write(headOf(answer, [...endToEnd(answer.rawHeaders), "connection", "close"]));
			answer.pipe(socket);
		});
		outgoing.on("error", () => (socket.writable ? refuse(NO_ANSWER) : socket.destroy()));
		socket.on("close", () => outgoing.destroy());
		outgoing.end();
	});

	return {
		server,
		close: () =>
			new Promise((closed) => {
				server.close(() => closed());
				server.closeAllConnections();
				for (const socket of upgraded) socket.destroy();
			}),
	};
}

/** The value of header `name`, when it has one. */
function one(incoming: IncomingMessage, name: string): string | undefined {
	const value = incoming.headers[name];
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** Where `incoming` came in, as Home Assistant says it. A chain of proxies names the browser's side first. */
function entranceOf(incoming: IncomingMessage): Entrance | undefined {
	const first = (name: string) => one(incoming, name)?.split(",").at(0)?.trim();
	const address = `${first("x-forwarded-proto")}://${first("x-forwarded-host")}`;
	if (!/^https?:/.test(address) || !URL.canParse(address)) return undefined;
	return { origin: new URL(address).origin, path: one(incoming, "x-ingress-path") };
}

const HOP_BY_HOP: ReadonlySet<string> = new Set(["connection", "keep-alive", "transfer-encoding"]);

/** `raw` (Node's flat list of names and values) without the headers of one connection and those that `also` names. */
export function endToEnd(raw: readonly string[], also: readonly string[] = []): string[] {
	return raw.filter((_, i) => {
		const name = raw[i - (i % 2)]!.toLowerCase();
		return !HOP_BY_HOP.has(name) && !also.includes(name);
	});
}

/** The status line and `headers` of `answer`, as they go on the wire. */
function headOf(answer: IncomingMessage, headers: readonly string[]): string {
	const lines = [`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}`];
	for (let i = 0; i < headers.length; i += 2) lines.push(`${headers[i]}: ${headers[i + 1]}`);
	return `${lines.join("\r\n")}\r\n\r\n`;
}
