// The script of a page without a sign-in. The sign-in plugin serves the route: its page signs in the person that the
// relay names, keeps the token and opens `route`.

/** The name of the sign-in route. */
export const ROUTE = "home-assistant";

/**
 * Sends the page to the sign-in route and keeps the current address. It asks the route first: a page that did not come
 * through ingress gets a refusal there and must stay as it is.
 */
export const SIGNED_OUT_SCRIPT = `(() => {
	const prefix = document.querySelector('meta[name="pi-prefix"]')?.content ?? "";
	const signIn = prefix + "/_pi-roam/sign-in/${ROUTE}/";
	const route = location.pathname.slice(prefix.length) + location.search;
	fetch(signIn).then(({ ok }) => {
		if (ok) location.replace(signIn + "#" + new URLSearchParams({ route }));
	}, () => {});
})();`;
