// The fallbacks in a context that has none of the secure APIs, as a page over plain HTTP.

import assert from "node:assert/strict";
import { createHash, getRandomValues, webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { INSECURE_CONTEXT_SCRIPT } from "../secure-context.ts";

/** The page's `crypto` and `navigator` after the script. */
function page(crypto: object = { getRandomValues }, navigator: object = {}) {
	const context = createContext({ crypto, navigator, DOMException });
	runInContext(INSECURE_CONTEXT_SCRIPT, context);
	return { crypto: crypto as Crypto, navigator: navigator as Navigator };
}

const hex = (buffer: ArrayBuffer) => Buffer.from(buffer).toString("hex");
const bytes = (text: string) => new TextEncoder().encode(text);

describe("crypto.subtle.digest", () => {
	const { subtle } = page().crypto;

	it("answers the published vectors of SHA-256 (FIPS 180-4)", async () => {
		const vectors = [
			["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
			["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
			[
				"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
				"248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
			],
			["a".repeat(1_000_000), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"],
		] as const;
		for (const [text, digest] of vectors) assert.equal(hex(await subtle.digest("SHA-256", bytes(text))), digest);
	});

	it("agrees with Node for every length around a block, and for a view into a buffer", async () => {
		for (let length = 0; length <= 130; length++) {
			const data = getRandomValues(new Uint8Array(length + 3)).subarray(3);
			const expected = createHash("sha256").update(data).digest("hex");
			assert.equal(hex(await subtle.digest({ name: "SHA-256" }, data)), expected, `${length} bytes`);
		}
	});

	it("refuses another algorithm", async () => {
		await assert.rejects(subtle.digest("SHA-1", bytes("abc")), { name: "NotSupportedError" });
	});
});

it("makes version 4 UUIDs", () => {
	const { crypto } = page();
	const uuids = Array.from({ length: 100 }, () => crypto.randomUUID());
	for (const uuid of uuids)
		assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(new Set(uuids).size, 100);
});

it("runs the holders of a lock one after another, also after one failed", async () => {
	const { locks } = page().navigator;
	const order: string[] = [];
	const hold = (name: string) => async () => {
		order.push(`${name} starts`);
		await new Promise((resolve) => setTimeout(resolve, 5));
		order.push(`${name} ends`);
		if (name === "a") throw new Error("a failed");
	};
	const a = locks.request("lock", hold("a"));
	const b = locks.request("lock", hold("b"));
	assert.equal(await locks.request("lock", { ifAvailable: true }, (lock) => lock), null);
	await assert.rejects(a, /a failed/);
	await b;
	assert.deepEqual(order, ["a starts", "a ends", "b starts", "b ends"]);
});

it("leaves the browser's own APIs alone", () => {
	const locks = {};
	const { crypto, navigator } = page({ subtle: webcrypto.subtle, randomUUID: webcrypto.randomUUID }, { locks });
	assert.equal(crypto.subtle, webcrypto.subtle);
	assert.equal(crypto.randomUUID, webcrypto.randomUUID);
	assert.equal(navigator.locks, locks);
});
