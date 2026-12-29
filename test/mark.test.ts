import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IngressMark, identityOf, OWNER_PROVIDER, PROVIDER } from "../mark.ts";

const OWNER = { id: "u-owner", name: "Olga", owner: true, admin: true };
const ADMIN = { id: "u-admin", name: "Ada", owner: false, admin: true };
const ENTRANCE = { origin: "https://home.example", path: "/api/hassio_ingress/abc" };

/** The request that the listener makes of the browser's `raw` headers. */
function forwarded(
	mark: IngressMark,
	user = ADMIN,
	raw: string[] = [],
	entrance: { origin: string; path?: string } = ENTRANCE,
) {
	const flat = mark.headers(raw, "127.0.0.1:8799", { path: undefined, ...entrance }, user);
	const headers = new Headers();
	for (let i = 0; i < flat.length; i += 2) headers.append(flat[i]!, flat[i + 1]!);
	return new Request("http://127.0.0.1:8799/", { headers });
}

describe("the relay", () => {
	it("answers the origin, the same origin as the framer, and the prefix", () => {
		const mark = new IngressMark();
		assert.deepEqual(mark.relay.verify(forwarded(mark)), {
			origin: "https://home.example",
			framer: "https://home.example",
			prefix: "/api/hassio_ingress/abc",
		});
	});

	it("answers no prefix when ingress named no path", () => {
		const mark = new IngressMark();
		const request = forwarded(mark, ADMIN, [], { origin: "http://home.local:8123" });
		assert.deepEqual(mark.relay.verify(request), {
			origin: "http://home.local:8123",
			framer: "http://home.local:8123",
		});
	});

	it("does not know a request without the secret, or with the secret of another start", () => {
		const mark = new IngressMark();
		const bare = new Request("http://127.0.0.1:8799/", { headers: { "x-forwarded-host": "home.example" } });
		assert.equal(mark.relay.verify(bare), undefined);
		assert.equal(mark.relay.verify(forwarded(new IngressMark())), undefined);
	});
});

describe("the forwarded headers", () => {
	it("drop the marks, the identity, the forwarded headers and the cookies that the browser sent", () => {
		const mark = new IngressMark();
		const { headers } = forwarded(mark, ADMIN, [
			"X-Pi-Home-Assistant-Owner",
			"1",
			"X-Pi-Home-Assistant-User",
			"u-owner",
			"X-Remote-User-Id",
			"u-owner",
			"X-Forwarded-Host",
			"evil.example",
			"Cookie",
			"ingress_session=x",
			"Host",
			"home.example",
			"Accept",
			"text/html",
		]);
		assert.equal(headers.get("x-pi-home-assistant-owner"), null);
		assert.equal(headers.get("x-pi-home-assistant-user"), "u-admin");
		assert.equal(headers.get("x-remote-user-id"), null);
		assert.equal(headers.get("x-forwarded-host"), "home.example");
		assert.equal(headers.get("cookie"), null);
		assert.equal(headers.get("host"), "127.0.0.1:8799");
		assert.equal(headers.get("accept"), "text/html");
	});
});

describe("the identity", () => {
	it("of the owner is the Pi's owner, with a provider of its own", () => {
		const identity = identityOf(forwarded(new IngressMark(), OWNER));
		assert.deepEqual(identity, { kind: "owner", provider: OWNER_PROVIDER, subject: "u-owner" });
	});

	it("of another admin is their own", () => {
		const identity = identityOf(forwarded(new IngressMark(), ADMIN));
		assert.deepEqual(identity, { kind: "identity", provider: PROVIDER, subject: "u-admin" });
	});

	it("is none without a marked user", () => {
		assert.equal(identityOf({ headers: new Headers() }), undefined);
	});
});
