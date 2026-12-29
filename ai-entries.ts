// Home Assistant's config entries of AI integrations, read from its storage file. No API of Home Assistant gives the
// keys. The file is no stable interface, so an entry of an unknown shape is left out.

/** Pi's provider for each integration that keeps a plain key or address in its config entry. */
const PROVIDERS = {
	openai_conversation: "openai",
	anthropic: "anthropic",
	google_generative_ai_conversation: "google",
	open_router: "openrouter",
	ollama: "ollama",
} as const;

export type AiProvider = (typeof PROVIDERS)[keyof typeof PROVIDERS];

export type AiEntry = {
	readonly id: string;
	readonly provider: AiProvider;
	readonly title: string;
	/** An Ollama server may need none. */
	readonly key: string | undefined;
	/** Ollama's address and the models that Home Assistant uses there. */
	readonly server?: { readonly url: string; readonly models: readonly string[] };
};

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? (value as Fields) : {});

const textOf = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

/** The usable AI entries in `text`, the content of the storage file. It throws when the file has another form. */
export function aiEntries(text: string): AiEntry[] {
	let file: Fields;
	try {
		file = fieldsOf(JSON.parse(text));
	} catch {
		// The parser's own message quotes the text, and with it perhaps a key.
		throw new Error("Home Assistant's config entries are not valid JSON");
	}
	const { entries } = fieldsOf(file.data);
	if (file.version !== 1 || !Array.isArray(entries))
		throw new Error("Home Assistant's config entries have an unknown form");
	return entries.flatMap((entry) => aiEntry(fieldsOf(entry)) ?? []);
}

function aiEntry(entry: Fields): AiEntry | undefined {
	const id = textOf(entry.entry_id);
	const domain = textOf(entry.domain);
	if (id === undefined || domain === undefined || !Object.hasOwn(PROVIDERS, domain)) return undefined;
	if (entry.disabled_by !== null && entry.disabled_by !== undefined) return undefined;
	const provider = PROVIDERS[domain as keyof typeof PROVIDERS];
	const data = fieldsOf(entry.data);
	const key = textOf(data.api_key);
	const common = { id, provider, title: textOf(entry.title) ?? provider, key };
	if (provider !== "ollama") return key === undefined ? undefined : common;
	const url = serverUrl(textOf(data.url));
	const models = modelsOf(entry.subentries);
	return url === undefined || models.length === 0 ? undefined : { ...common, server: { url, models } };
}

/** An address that a request can use. `fetch` refuses one with a password in it. */
function serverUrl(text: string | undefined): string | undefined {
	const url = text === undefined ? null : URL.parse(text);
	if (url === null || !/^https?:$/.test(url.protocol) || url.username !== "" || url.password !== "") return undefined;
	return url.href.replace(/\/+$/, "");
}

function modelsOf(subentries: unknown): string[] {
	if (!Array.isArray(subentries)) return [];
	return [...new Set(subentries.flatMap((subentry) => textOf(fieldsOf(fieldsOf(subentry).data).model) ?? []))];
}
