// The model providers whose key is in Home Assistant: one kind for each provider, because Pi Roam picks the code of a
// request by the kind.

import { obj } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { AiProvider } from "./ai-entries.ts";
import { homeAssistantPlugin } from "./plugin.ts";

// Without `make`, only this plugin makes them.
const aiKind = (provider: AiProvider) =>
	homeAssistantPlugin.thing(provider, { implements: ModelProvider, version: 1, ticks: {}, input: obj({}) });

export type AiKind = ReturnType<typeof aiKind>;

export const AI_KINDS: readonly { readonly provider: AiProvider; readonly name: string; readonly Kind: AiKind }[] = [
	{ provider: "openai", name: "OpenAI", Kind: aiKind("openai") },
	{ provider: "anthropic", name: "Anthropic", Kind: aiKind("anthropic") },
	{ provider: "google", name: "Google", Kind: aiKind("google") },
	{ provider: "openrouter", name: "OpenRouter", Kind: aiKind("openrouter") },
	{ provider: "ollama", name: "Ollama", Kind: aiKind("ollama") },
];
