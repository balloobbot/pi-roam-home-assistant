// The browser gives some APIs only to a secure context: HTTPS or localhost. Many people open Home Assistant over plain
// HTTP on their network, and Pi Roam's page needs these APIs there. The script adds each one only when it is missing.

export const INSECURE_CONTEXT_SCRIPT = `(() => {
	const add = (target, name, value) => {
		if (target[name] === undefined) Object.defineProperty(target, name, { value, configurable: true });
	};

	// SHA-256 (FIPS 180-4). Its constants are the first 32 bits of the fractional parts of the cube roots (K) and square
	// roots (H) of the first primes.
	const primes = [];
	for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p !== 0)) primes.push(n);
	const fraction = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
	const K = primes.map((p) => fraction(Math.cbrt(p)));
	const H = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)));
	const rotate = (x, by) => (x >>> by) | (x << (32 - by));
	const sha256 = (bytes) => {
		const padded = new Uint8Array(((bytes.length + 72) >> 6) << 6);
		padded.set(bytes);
		padded[bytes.length] = 0x80;
		const view = new DataView(padded.buffer);
		view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29));
		view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);
		const hash = Uint32Array.from(H);
		const w = new Uint32Array(64);
		for (let block = 0; block < padded.length; block += 64) {
			for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
			for (let i = 16; i < 64; i++) {
				const s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
				const s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
				w[i] = w[i - 16] + s0 + w[i - 7] + s1;
			}
			let [a, b, c, d, e, f, g, h] = hash;
			for (let i = 0; i < 64; i++) {
				const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
				const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
				const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
				const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
				[h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
			}
			[a, b, c, d, e, f, g, h].forEach((x, i) => { hash[i] += x; });
		}
		const out = new DataView(new ArrayBuffer(32));
		hash.forEach((x, i) => out.setUint32(i * 4, x));
		return out.buffer;
	};
	add(crypto, "subtle", {
		digest: async (algorithm, data) => {
			const name = algorithm.name ?? algorithm;
			if (name.toUpperCase() !== "SHA-256") throw new DOMException(name + " needs HTTPS", "NotSupportedError");
			return sha256(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
		},
	});

	add(crypto, "randomUUID", () => {
		const bytes = crypto.getRandomValues(new Uint8Array(16));
		// Version 4, variant 1 (RFC 9562).
		bytes[6] = (bytes[6] & 0x0f) | 0x40;
		bytes[8] = (bytes[8] & 0x3f) | 0x80;
		const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
		return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
	});

	// Exclusive locks inside this page. Another tab does not see them.
	const held = new Map();
	add(navigator, "locks", {
		request: async (name, ...rest) => {
			const run = rest.pop();
			if (rest[0]?.ifAvailable && held.has(name)) return run(null);
			const before = held.get(name);
			const { promise, resolve } = Promise.withResolvers();
			held.set(name, promise);
			await before;
			try {
				return await run({ name, mode: "exclusive" });
			} finally {
				if (held.get(name) === promise) held.delete(name);
				resolve();
			}
		},
	});

	add(navigator, "clipboard", {
		writeText: async (text) => {
			const focused = document.activeElement;
			const area = document.createElement("textarea");
			area.value = text;
			area.style.position = "fixed";
			// Inside an open dialog, only the dialog's own elements can take the focus.
			(focused?.closest("[role=dialog]") ?? document.body).append(area);
			area.select();
			const copied = document.execCommand("copy");
			area.remove();
			focused?.focus();
			if (!copied) throw new DOMException("The browser refused the copy", "NotAllowedError");
		},
	});
})();`;
