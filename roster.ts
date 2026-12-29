// Home Assistant's users as this Pi knows them. The owner is the Pi's owner. Each other admin is a person here with a
// role at Global. A user who is no longer an admin loses their person, and with it their sign-ins.

import {
	type Context,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { People, RolePersons, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { SignInFlow } from "@earendil-works/pi-roam/v1/server/sign-in";
import { supervisorToken, webSocketUrl } from "./config.ts";
import { PROVIDER } from "./mark.ts";
import { homeAssistantPlugin } from "./plugin.ts";
import { ADMIN_GROUP, type HomeAssistantUser, readUsers } from "./users.ts";

export class Roster {
	#users: ReadonlyMap<string, HomeAssistantUser> = new Map();
	#refreshing: Promise<void> | undefined;
	#failed = false;
	readonly #host: ServerRuntime["host"];
	readonly #flow: Reference<typeof SignInFlow>;
	readonly #context: Context;

	constructor(host: ServerRuntime["host"], flow: Reference<typeof SignInFlow>, context: Context) {
		this.#host = host;
		this.#flow = flow;
		this.#context = context;
	}

	/**
	 * The user `id` that ingress named, when they may use Pi. `groups` are the user's groups as ingress named them; an
	 * older Supervisor names none. A user that the last read does not show, or shows with other rights, causes one read.
	 */
	async admit(id: string, groups: readonly string[] | undefined): Promise<HomeAssistantUser | undefined> {
		const admin = groups?.includes(ADMIN_GROUP);
		const agrees = (user: HomeAssistantUser | undefined) =>
			user !== undefined && (admin === undefined || user.admin === admin);
		if (!agrees(this.#users.get(id))) await this.refresh();
		const user = this.#users.get(id);
		return user?.admin && admin !== false ? user : undefined;
	}

	/** Reads the users and applies them. Calls at the same time share one read. A failure keeps the last users. */
	refresh(): Promise<void> {
		this.#refreshing ??= this.#read().finally(() => {
			this.#refreshing = undefined;
		});
		return this.#refreshing;
	}

	/** `refresh`, with a failure in the log. A failure that lasts is there once. */
	async refreshReported(): Promise<void> {
		try {
			await this.refresh();
			this.#failed = false;
		} catch (error) {
			if (!this.#failed && !this.#context.abortSignal?.aborted)
				reportError("home-assistant: reading the users", error, this.#context);
			this.#failed = true;
		}
	}

	async #read(): Promise<void> {
		const token = supervisorToken();
		if (token === undefined) throw new Error("SUPERVISOR_TOKEN_FILE and SUPERVISOR_TOKEN give no token");
		const users = await readUsers(webSocketUrl(), token);
		await this.#apply(users.filter((user) => user.admin && !user.owner));
		this.#users = new Map(users.map((user) => [user.id, user]));
	}

	async #apply(admins: readonly HomeAssistantUser[]): Promise<void> {
		const source = { plugin: homeAssistantPlugin.name, provider: PROVIDER, scope: "users" };
		const members = admins.map(({ id, name }) => ({ subject: id, name }));
		await this.#flow.syncPeople({ source, members }, this.#context);
		await this.#host.root(async (ctx) => {
			const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
			const withRole = await until(roles.persons, () => true, ctx);
			const owner = await (await ctx.get(People, {})).owner({}, ctx);
			for (const { subject } of members) {
				const person = await this.#flow.personOf({ provider: PROVIDER, subject }, ctx);
				// A role that a person set here stays.
				if (person === null || withRole.includes(person)) continue;
				const principal: PiRoamPrincipal = { kind: "person", person: owner.person, name: owner.name };
				await this.#host.root(
					async (asOwner) => {
						const share = withTicks(await asOwner.get(Workspace, { workspace: PI_WORKSPACE }), "share");
						if (share === undefined) throw new Error("The owner may not share Global");
						await share.setRole({ party: { kind: "person", person }, role: "admin" }, asOwner);
					},
					ctx,
					{ principal },
				);
			}
		}, this.#context);
	}
}
