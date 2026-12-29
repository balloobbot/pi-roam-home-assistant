// A stand-in for Home Assistant's ingress (Core and Supervisor), in front of the plugin's listener. It has no login: the
// outer page takes the user from `?user=owner|admin|user`. It accepts connections from this machine only, also on a LAN
// address, because its owner controls the Pi and so has a shell here.
//
//   node dev/fake-ingress.mjs --port 8811 --target 8812 [--host 192.168.1.74] [--prefix]
//
// `--prefix` serves the app below /api/hassio_ingress/<token>/ and removes that path, as the real ingress does. Without
// it the app has the whole origin and only the outer page has a path of its own.
//
// At /core/websocket it relays Home Assistant's WebSocket API, as the Supervisor does, and adds an admin and a user who
// is no admin to the list of users. HOME_ASSISTANT_WEBSOCKET_URL names the real one, SUPERVISOR_TOKEN its token.

import { createServer, request } from "node:http";
import { parseArgs } from "node:util";
import { WebSocket, WebSocketServer } from "ws";

const { values } = parseArgs({
	options: {
		port: { type: "string", default: "8811" },
		target: { type: "string", default: "8812" },
		host: { type: "string", default: "127.0.0.1" },
		prefix: { type: "boolean", default: false },
	},
});
const PREFIX = values.prefix ? "/api/hassio_ingress/fake-token" : "";
const OUTER = "/fake-home-assistant";
const SOCKET = "/core/websocket";
const HOME_ASSISTANT = process.env.HOME_ASSISTANT_WEBSOCKET_URL;

const added = (id, name, group) => ({
	id,
	username: id,
	name,
	is_owner: false,
	is_active: true,
	local_only: false,
	system_generated: false,
	group_ids: [group],
	credentials: [],
});
const ADDED = [added("fake-admin", "Ada Admin", "system-admin"), added("fake-user", "Uma User", "system-users")];

/** Relays a connection to Home Assistant's WebSocket API, with `ADDED` in the list of users. */
function relay(client) {
	const upstream = new WebSocket(HOME_ASSISTANT);
	let lists;
	client.on("message", (data) => {
		const message = JSON.parse(data);
		if (message.type === "config/auth/list") lists = message.id;
		upstream.send(String(data));
	});
	upstream.on("message", (data) => {
		const message = JSON.parse(data);
		if (message.type === "result" && message.success && message.id === lists) message.result.push(...ADDED);
		client.send(JSON.stringify(message));
	});
	client.on("close", () => upstream.close());
	upstream.on("close", () => client.close());
	upstream.on("error", () => client.close());
}

/** Home Assistant's own owner. */
function readOwner() {
	const { promise, resolve, reject } = Promise.withResolvers();
	const socket = new WebSocket(HOME_ASSISTANT);
	socket.on("error", reject);
	socket.on("message", (data) => {
		const message = JSON.parse(data);
		if (message.type === "auth_required")
			socket.send(JSON.stringify({ type: "auth", access_token: process.env.SUPERVISOR_TOKEN }));
		else if (message.type === "auth_ok") socket.send(JSON.stringify({ id: 1, type: "config/auth/list" }));
		else {
			socket.close();
			const owner = message.result?.find((user) => user.is_owner);
			if (owner === undefined) reject(new Error(`Home Assistant names no owner: ${message.type}`));
			else resolve(owner);
		}
	});
	return promise;
}

const owner = await readOwner();
const USERS = { owner, admin: ADDED[0], user: ADDED[1] };

const cookie = (incoming) => /(?:^|; )fake_user=(\w+)/.exec(incoming.headers.cookie ?? "")?.[1];

/** Opens the request to the app for `incoming`, with the headers that ingress adds. */
function forward(incoming) {
	const user = USERS[cookie(incoming)];
	const headers = {};
	for (const [name, value] of Object.entries(incoming.headers))
		if (!name.startsWith("x-remote-user-") && !name.startsWith("x-forwarded-") && name !== "x-ingress-path")
			headers[name] = value;
	Object.assign(headers, {
		"x-forwarded-for": incoming.socket.remoteAddress,
		"x-forwarded-host": incoming.headers.host,
		"x-forwarded-proto": "http",
	});
	if (user !== undefined)
		Object.assign(headers, {
			"x-remote-user-id": user.id,
			"x-remote-user-name": user.username ?? "",
			"x-remote-user-display-name": user.name,
			"x-remote-user-groups": user.group_ids.join(","),
		});
	if (PREFIX !== "") headers["x-ingress-path"] = PREFIX;
	const path = incoming.url.slice(PREFIX.length) || "/";
	return request({ host: "127.0.0.1", port: Number(values.target), method: incoming.method, path, headers });
}

const own = (incoming) => incoming.socket.remoteAddress === incoming.socket.localAddress;

const server = createServer((incoming, response) => {
	if (!own(incoming)) return response.writeHead(403).end();
	const url = new URL(incoming.url, "http://fake");
	if (url.pathname === OUTER) {
		const user = url.searchParams.get("user") ?? "owner";
		if (USERS[user] === undefined) return response.writeHead(400).end("Unknown user");
		response.writeHead(200, {
			"content-type": "text/html; charset=utf-8",
			"set-cookie": `fake_user=${user}; Path=/; HttpOnly; SameSite=Strict`,
		});
		return response.end(`<!doctype html><title>Fake Home Assistant</title>
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;font:14px sans-serif}
header{padding:8px;background:#18bcf2;color:#fff}iframe{flex:1;border:0}</style>
<header>Fake Home Assistant: ${user}</header><iframe src="${PREFIX}/"></iframe>`);
	}
	if (!incoming.url.startsWith(`${PREFIX}/`)) {
		console.log(`404 outside the prefix: ${incoming.method} ${incoming.url}`);
		return response.writeHead(404).end("Not the app's path");
	}
	const outgoing = forward(incoming);
	outgoing.on("response", (answer) => {
		response.writeHead(answer.statusCode, answer.headers);
		response.flushHeaders();
		answer.pipe(response);
	});
	outgoing.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
	response.on("close", () => outgoing.destroy());
	incoming.pipe(outgoing);
});

const sockets = new WebSocketServer({ noServer: true });
server.on("upgrade", (incoming, socket, head) => {
	if (!own(incoming)) return socket.destroy();
	if (incoming.url === SOCKET) return sockets.handleUpgrade(incoming, socket, head, relay);
	if (!incoming.url.startsWith(`${PREFIX}/`)) {
		console.log(`404 outside the prefix: WebSocket ${incoming.url}`);
		return socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n");
	}
	const outgoing = forward(incoming);
	outgoing.on("upgrade", (answer, upstream, upstreamHead) => {
		const lines = Object.entries(answer.headers).map(([name, value]) => `${name}: ${value}\r\n`);
		socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("")}\r\n`);
		socket.write(upstreamHead);
		upstream.write(head);
		upstream.on("error", () => socket.destroy());
		upstream.on("close", () => socket.destroy());
		socket.on("close", () => upstream.destroy());
		socket.pipe(upstream).pipe(socket);
	});
	outgoing.on("response", (answer) => {
		socket.end(`HTTP/1.1 ${answer.statusCode} Refused\r\nconnection: close\r\n\r\n`);
		answer.resume();
	});
	outgoing.on("error", () => socket.destroy());
	socket.on("error", () => outgoing.destroy());
	outgoing.end();
});

server.listen(Number(values.port), values.host, () =>
	console.log(`http://${values.host}:${values.port}${OUTER}?user=owner`),
);
