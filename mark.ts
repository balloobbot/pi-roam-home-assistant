// The marks on the requests that the ingress listener forwards to Pi Roam on loopback.
// Any process of this machine can connect to Pi Roam on loopback. The secret tells the listener's requests apart.

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { HttpRelay, HttpRequest } from "@earendil-works/pi-roam/v1/server";
import type { RelayedIdentity } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { HomeAssistantUser } from "./users.ts";

export const RELAY = "home-assistant";

/** The provider of the admins' identities. */
export const PROVIDER = "home-assistant";

/**
 * The provider of the owner's identity. It is not `PROVIDER`: a user who is no longer the owner must not keep the
 * owner's sign-in.
 */
export const OWNER_PROVIDER = "home-assistant-owner";

const PREFIX = "x-pi-home-assistant-";
const SECRET = `${PREFIX}secret`;
const ORIGIN = `${PREFIX}origin`;
const PATH = `${PREFIX}path`;
const OWNER = `${PREFIX}owner`;
const USER = `${PREFIX}user`;

/** Headers that the listener does not pass on: those of one connection, the ingress session, and what ingress adds. */
const DROPPED: ReadonlySet<string> = new Set([
	"connection",
	"keep-alive",
	"proxy-connection",
	"te",
	"upgrade",
	"expect",
	"host",
	"cookie",
	"forwarded",
	"x-ingress-path",
	"x-hass-source",
]);
const DROPPED_PREFIXES = ["x-forwarded-", "x-remote-user-", PREFIX];

const dropped = (name: string) => DROPPED.has(name) || DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix));

/** Where a request came in: the page's origin, and the path that ingress removed (none: ingress named no path). */
export type Entrance = { readonly origin: string; readonly path: string | undefined };

/** What the relay answers. Pi Roam 1.12.0 ignores `prefix`. */
type Verified = { readonly origin: string; readonly framer: string; readonly prefix?: string };

export class IngressMark {
	readonly #secret = Buffer.from(randomBytes(32).toString("hex"));

	readonly relay: HttpRelay = { name: RELAY, verify: (request) => this.#verify(request.headers) };

	/**
	 * The headers of the request to Pi Roam at `host`, as a flat list of names and values. `raw` is the browser's list in
	 * the same form (Node's `rawHeaders`).
	 */
	headers(raw: readonly string[], host: string, { origin, path }: Entrance, user: HomeAssistantUser): string[] {
		const headers = ["host", host];
		for (let i = 0; i + 1 < raw.length; i += 2) {
			const name = raw[i]!.toLowerCase();
			if (!dropped(name)) headers.push(name, raw[i + 1]!);
		}
		// Pi Roam asks the relays only about a request with a forwarded header.
		headers.push("x-forwarded-host", new URL(origin).host);
		headers.push(SECRET, this.#secret.toString(), ORIGIN, origin, USER, user.id);
		if (user.owner) headers.push(OWNER, "1");
		if (path !== undefined) headers.push(PATH, path);
		return headers;
	}

	#verify(headers: Headers): Verified | undefined {
		const presented = Buffer.from(headers.get(SECRET) ?? "");
		if (presented.length !== this.#secret.length || !timingSafeEqual(presented, this.#secret)) return undefined;
		const origin = headers.get(ORIGIN) ?? "";
		const prefix = headers.get(PATH);
		// Home Assistant's frontend shows the page in a frame, on the page's own origin.
		return { origin, framer: origin, ...(prefix === null ? {} : { prefix }) };
	}
}

/** The identity behind `request`. Pi Roam asks only about a request that the relay verified. */
export function identityOf(request: Pick<HttpRequest, "headers">): RelayedIdentity | undefined {
	const subject = request.headers.get(USER);
	if (subject === null) return undefined;
	return request.headers.has(OWNER)
		? { kind: "owner", provider: OWNER_PROVIDER, subject }
		: { kind: "identity", provider: PROVIDER, subject };
}
