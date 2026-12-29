# Home Assistant

A [Pi Roam](https://github.com/earendil-works/pi) plugin. It lets Pi Roam run as a Home Assistant app behind ingress.

- **Sign-in.** Home Assistant names the user of each request, so nobody needs a link or a token. The owner of Home Assistant is the owner of the Pi. Each other administrator is a person of their own, with the role Admin at Global. Users who are not administrators get no access. A user who loses their administrator rights loses their sign-ins.
- **MCP.** The plugin adds one MCP server "Home Assistant" at Global. It is signed in with the token of the app. If you delete it, it returns at the next start.
- **REST API.** The agents learn from their prompt how to call the API with `$SUPERVISOR_TOKEN`.
- **Plain HTTP.** Browsers give some functions only to HTTPS pages. The plugin adds replacements for the ones that are missing: `crypto.subtle.digest` (SHA-256 only), `crypto.randomUUID`, `navigator.locks` (one page only) and `navigator.clipboard.writeText`.

An administrator can do everything in the Pi. This includes opening the private places of other people and running commands with the token of the app.

Pi Roam 1.12.0 can't serve its page below a path. Home Assistant's ingress needs that, so this plugin also needs a Pi Roam that reads `prefix` from a relay.

## Configuration

The plugin reads the environment. A Home Assistant app needs none of the overrides.

| Variable | Default |
| --- | --- |
| `SUPERVISOR_TOKEN` | set by the Supervisor |
| `HOME_ASSISTANT_API_URL` | `http://supervisor/core/api` |
| `HOME_ASSISTANT_MCP_URL` | `http://supervisor/core/api/mcp` |
| `HOME_ASSISTANT_WEBSOCKET_URL` | `ws://supervisor/core/websocket` |
| `HOME_ASSISTANT_INGRESS_PORT` | `8099` |
| `HOME_ASSISTANT_INGRESS_PEER` | `172.30.32.2`, the only address that may connect |

The MCP server needs the integration "Model Context Protocol Server" in Home Assistant.

## Development

Use Node 26.15.1 or later.

```sh
npm install --ignore-scripts
npm run check
npm test
```

`dev/fake-ingress.mjs` stands in for Home Assistant's ingress. `dev/e2e.mjs` runs Pi Roam behind it and opens the page in a headless browser as the owner, as an administrator and as another user. Both need a Home Assistant for tests and a token of its owner in `SUPERVISOR_TOKEN`. The head of each file lists the options.
