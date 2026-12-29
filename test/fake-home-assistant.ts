// A stand-in for Home Assistant's WebSocket API that lists `users`.

import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

/** A user as `config/auth/list` answers one. */
export function haUser(id: string, name: string, role: "owner" | "admin" | "user") {
	return {
		id,
		username: id,
		name,
		is_owner: role === "owner",
		is_active: true,
		local_only: false,
		system_generated: false,
		group_ids: [role === "user" ? "system-users" : "system-admin"],
		credentials: [],
	};
}

export type FakeHomeAssistant = {
	readonly url: string;
	users: ReturnType<typeof haUser>[];
	/** How often the list was read. */
	reads: number;
	close(): void;
};

export async function fakeHomeAssistant(token: string): Promise<FakeHomeAssistant> {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	const fake: FakeHomeAssistant = {
		url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
		users: [],
		reads: 0,
		close: () => {
			for (const client of server.clients) client.terminate();
			server.close();
		},
	};
	server.on("connection", (socket) => {
		const send = (message: object) => socket.send(JSON.stringify(message));
		send({ type: "auth_required" });
		socket.on("message", (data) => {
			const message = JSON.parse(String(data));
			if (message.type === "auth")
				return send({ type: message.access_token === token ? "auth_ok" : "auth_invalid" });
			fake.reads++;
			send({ id: message.id, type: "result", success: true, result: fake.users });
		});
	});
	return fake;
}
