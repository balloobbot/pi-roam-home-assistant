// Home Assistant's users, read over its WebSocket API.

import { arr, bool, checkValue, nul, obj, type Schema, type Static, str, union } from "@earendil-works/pi-roam/v1";

/** Home Assistant's group of the admins. */
export const ADMIN_GROUP = "system-admin";

export type HomeAssistantUser = {
	readonly id: string;
	readonly name: string;
	readonly owner: boolean;
	/** The owner is always an admin. */
	readonly admin: boolean;
};

/** `schema` that lets unknown fields through: Home Assistant may add fields. */
function open<T>(schema: Schema<T>): Schema<T> {
	return { ...schema, additionalProperties: true } as Schema<T>;
}

const UserList = arr(
	open(
		obj({
			id: str({ min: 1 }),
			username: union([str(), nul()]),
			name: union([str(), nul()]),
			is_owner: bool(),
			is_active: bool(),
			system_generated: bool(),
			group_ids: arr(str()),
		}),
	),
);

/** The answer of `config/auth/list` as users. It leaves out the inactive users and the users of the system. */
export function usersOf(answer: unknown): HomeAssistantUser[] {
	const wrong = checkValue(UserList, answer);
	if (wrong !== undefined) throw new Error(`Home Assistant's list of users has another form: ${wrong}`);
	return (answer as Static<typeof UserList>)
		.filter((user) => user.is_active && !user.system_generated)
		.map((user) => ({
			id: user.id,
			// Pi Roam takes names of 1 to 200 characters.
			name: (user.name?.trim() || user.username || user.id).slice(0, 200),
			owner: user.is_owner,
			admin: user.is_owner || user.group_ids.includes(ADMIN_GROUP),
		}));
}

const TIMEOUT_MS = 10_000;

type Message = { type?: string; success?: boolean; result?: unknown; error?: { message?: string } };

/** Reads the users at WebSocket address `url`, signed in with `token` (an admin's). */
export async function readUsers(url: string, token: string): Promise<HomeAssistantUser[]> {
	const { promise, resolve, reject } = Promise.withResolvers<unknown>();
	const socket = new WebSocket(url);
	const timer = setTimeout(() => reject(new Error("Home Assistant did not answer in time")), TIMEOUT_MS);
	socket.onerror = () => reject(new Error(`No connection to Home Assistant at ${url}`));
	socket.onclose = () => reject(new Error("Home Assistant closed the connection"));
	socket.onmessage = ({ data }) => {
		const message = JSON.parse(String(data)) as Message;
		switch (message.type) {
			case "auth_required":
				socket.send(JSON.stringify({ type: "auth", access_token: token }));
				break;
			case "auth_ok":
				socket.send(JSON.stringify({ id: 1, type: "config/auth/list" }));
				break;
			case "auth_invalid":
				reject(new Error("Home Assistant refused the token"));
				break;
			case "result":
				if (message.success) resolve(message.result);
				else reject(new Error(`Home Assistant refused the list of users: ${message.error?.message}`));
				break;
		}
	};
	try {
		return usersOf(await promise);
	} finally {
		clearTimeout(timer);
		socket.close();
	}
}
