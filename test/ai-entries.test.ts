import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { aiEntries } from "../ai-entries.ts";

const FIXTURE = await readFile(new URL("config-entries.json", import.meta.url), "utf8");

describe("Home Assistant's AI entries", () => {
	it("maps each integration to its provider, and leaves out an entry that is disabled or has no key", () => {
		assert.deepEqual(
			aiEntries(FIXTURE).map(({ id, provider, key }) => [id, provider, key]),
			[
				["openai", "openai", "fake-openai"],
				["openai-2", "openai", "fake-openai-2"],
				["anthropic", "anthropic", "fake-anthropic"],
				["google", "google", "fake-google"],
				["openrouter", "openrouter", "fake-openrouter"],
				["ollama", "ollama", undefined],
			],
		);
	});

	it("reads Ollama's address and its models, each once", () => {
		assert.deepEqual(aiEntries(FIXTURE).at(-1)?.server, {
			url: "http://ollama.example:11434",
			models: ["qwen3:8b", "gemma3"],
		});
	});

	it("refuses an unknown form without quoting the file", () => {
		const refused = (text: string) =>
			assert.throws(
				() => aiEntries(text),
				(error: Error) => /config entries/.test(error.message) && !error.message.includes("fake"),
			);
		refused('{"api_key": "fake-key" oops');
		refused("null");
		refused('{"version": 1, "data": {"entries": {}}}');
		refused(FIXTURE.replace('"version": 1', '"version": 2'));
	});
});
