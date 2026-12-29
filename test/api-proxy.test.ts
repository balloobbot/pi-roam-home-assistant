import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { apiProxy } from "../api-proxy.ts";
import { supervisorToken } from "../config.ts";

const portOf = (server: Server) => (server.address() as AddressInfo).port;

describe("the proxy of the REST API", () => {
	const seen: { method?: string; url?: string; authorization?: string; body: string }[] = [];
	const finish = Promise.withResolvers<void>();
	let home: Server;
	let proxy: Server;
	let token: string | undefined = "secret";

	before(async () => {
		home = createServer(async (incoming, response) => {
			let body = "";
			for await (const chunk of incoming) body += chunk;
			const { method, url, headers } = incoming;
			seen.push({ method, url, authorization: headers.authorization, body });
			response.write("first");
			if (url === "/core/api/stream") await finish.promise;
			response.end("last");
		}).listen(0, "127.0.0.1");
		await once(home, "listening");
		proxy = apiProxy({ target: `http://127.0.0.1:${portOf(home)}/core/api`, token: () => token });
		proxy.listen(0, "127.0.0.1");
		await once(proxy, "listening");
	});
	after(() => {
		proxy.close();
		home.close();
	});

	/** `path` goes out as it is: `fetch` would resolve its dots. */
	const status = async (path: string) => {
		const [answer] = await once(request({ port: portOf(proxy), host: "127.0.0.1", path }).end(), "response");
		answer.resume();
		return answer.statusCode;
	};

	it("adds the token and passes the method, the query and the body", async () => {
		const answer = await fetch(`http://127.0.0.1:${portOf(proxy)}/api/services/light/turn_on?return_response`, {
			method: "POST",
			headers: { authorization: "Bearer other" },
			body: "{}",
		});
		assert.equal(await answer.text(), "firstlast");
		const url = "/core/api/services/light/turn_on?return_response";
		assert.deepEqual(seen.at(-1), { method: "POST", url, authorization: "Bearer secret", body: "{}" });
	});

	it("passes a stream as it comes", async () => {
		const answer = await fetch(`http://127.0.0.1:${portOf(proxy)}/api/stream`);
		const reader = answer.body!.getReader();
		assert.equal(new TextDecoder().decode((await reader.read()).value), "first");
		finish.resolve();
		assert.equal(new TextDecoder().decode((await reader.read()).value), "last");
	});

	it("refuses paths that are not below /api/", async () => {
		const before = seen.length;
		for (const path of ["/", "/api", "/apix/", "/auth/token", "/api/../../info", "/api/%2e%2e/%2e%2e/info"])
			assert.equal(await status(path), 404, path);
		assert.equal(seen.length, before);
	});

	it("says when there is no token", async () => {
		token = undefined;
		assert.equal(await status("/api/"), 503);
	});
});

describe("the token", () => {
	it("is from the file when there is one, and never from the variable then", async () => {
		const folder = await mkdtemp(join(tmpdir(), "pi-roam-home-assistant-"));
		const file = join(folder, "token");
		await writeFile(file, "from-file\n");
		process.env.SUPERVISOR_TOKEN = "from-variable";
		assert.equal(supervisorToken(), "from-variable");
		process.env.SUPERVISOR_TOKEN_FILE = file;
		assert.equal(supervisorToken(), "from-file");
		await rm(folder, { recursive: true });
		assert.equal(supervisorToken(), undefined);
	});
});
