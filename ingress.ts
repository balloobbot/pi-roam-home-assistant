// Home Assistant's ingress on this Pi: the listener, the relay that admits its requests, and who stands behind them.

import { once } from "node:events";
import { contribute, type FacetHost, type PiRoamPrincipal, sleep } from "@earendil-works/pi-roam/v1";
import { Http, PageHeadScripts, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	RelayedIdentities,
	SignInFlow,
	type SignInProvider,
	SignInProviders,
} from "@earendil-works/pi-roam/v1/server/sign-in";
import { ingressPeer, ingressPort } from "./config.ts";
import { ingressListener } from "./listener.ts";
import { IngressMark, identityOf, OWNER_PROVIDER, PROVIDER, RELAY } from "./mark.ts";
import { messages } from "./messages.ts";
import { homeAssistantPlugin } from "./plugin.ts";
import { Roster } from "./roster.ts";
import { INSECURE_CONTEXT_SCRIPT } from "./secure-context.ts";
import { ROUTE, SIGNED_OUT_SCRIPT } from "./signed-out.ts";

const REFRESH_MS = 5 * 60_000;

export function serveIngress(host: FacetHost<PiRoamPrincipal>): void {
	// An object contributes to a registry once, so each of these has an object of its own.
	for (const name of [PROVIDER, OWNER_PROVIDER])
		contribute(host, homeAssistantPlugin.id(`provider-${name}`), (self) => {
			self.contribute(SignInProviders, {
				name,
				title: messages.message("signIn"),
				routes: {},
			} satisfies SignInProvider);
		});
	contribute(host, homeAssistantPlugin.id("insecure-context"), (self) => {
		self.contribute(PageHeadScripts, { source: INSECURE_CONTEXT_SCRIPT, when: "always" });
	});
	contribute(host, homeAssistantPlugin.id("signed-out"), (self) => {
		self.contribute(PageHeadScripts, { source: SIGNED_OUT_SCRIPT, when: "signedOut" });
	});
	contribute(host, homeAssistantPlugin.id("ingress"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const flow = self.get(SignInFlow, {});
		const mark = new IngressMark();
		self.contribute(Http, { relays: [mark.relay] });
		self.contribute(RelayedIdentities, {
			relay: RELAY,
			route: ROUTE,
			// A page that signs out loads again. It is then signed in as the same Home Assistant user.
			leave: "/",
			identityOf,
			// No identity here is a joining one.
			joined: async () => {},
		});
		self.onLive(async (ctx) => {
			const roster = new Roster(runtime.value.host, flow, ctx);
			const { server, close } = ingressListener({
				peer: ingressPeer(),
				mark,
				port: () => runtime.value.listening()?.port,
				admit: (id, groups) => roster.admit(id, groups),
			});
			// A port in use fails here. Chord reports it and calls this routine again after a pause.
			server.listen(ingressPort(), "0.0.0.0");
			await once(server, "listening");
			try {
				for (;;) {
					await roster.refreshReported();
					await sleep(REFRESH_MS, ctx);
				}
			} finally {
				await close();
			}
		});
	});
}
