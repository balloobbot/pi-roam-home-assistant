# Home Assistant

A [Pi Roam](https://github.com/earendil-works/pi) plugin. It lets Pi Roam run as a Home Assistant app behind ingress.

- **Sign-in.** Home Assistant names the user of each request, so nobody needs a link or a token. The owner of Home Assistant is the owner of the Pi. Each other administrator is a person of their own, with the role Admin at Global. Users who are not administrators get no access. A user who loses their administrator rights loses their sign-ins.
- **MCP.** The plugin adds one MCP server "Home Assistant" at Global. It is signed in with the token of the app. If you delete it, it returns at the next start.
- **AI keys.** The plugin adds a model provider at Global for each AI integration of Home Assistant that keeps a key. See below.
- **REST API.** The plugin serves Home Assistant's REST API at `http://127.0.0.1:8098/api/` and adds the token of the app. The agents learn this address from their prompt. They need no token.
- **Plain HTTP.** Browsers give some functions only to HTTPS pages. The plugin adds replacements for the ones that are missing: `crypto.subtle.digest` (SHA-256 only), `crypto.randomUUID`, `navigator.locks` (one page only) and `navigator.clipboard.writeText`.

An administrator can do everything in the Pi. This includes opening the private places of other people and running commands on Home Assistant with the rights of the app.

The agents' commands get the environment of Pi Roam. If the token is only in the file, no agent prints it by accident. This is no sandbox: an agent that looks for the file can read it.

Pi Roam 1.12.0 can't serve its page below a path. Home Assistant's ingress needs that, so this plugin also needs a Pi Roam that reads `prefix` from a relay.

## Configuration

The plugin reads the environment. A Home Assistant app needs none of the overrides.

| Variable | Default |
| --- | --- |
| `SUPERVISOR_TOKEN_FILE` | none. The path of a file with the token of the app. Set it in an app, and start Pi Roam without `SUPERVISOR_TOKEN` and `HASSIO_TOKEN`. |
| `SUPERVISOR_TOKEN` | none. The plugin reads it only when `SUPERVISOR_TOKEN_FILE` is not set. |
| `HOME_ASSISTANT_API_URL` | `http://supervisor/core/api` |
| `HOME_ASSISTANT_MCP_URL` | `http://supervisor/core/api/mcp` |
| `HOME_ASSISTANT_WEBSOCKET_URL` | `ws://supervisor/core/websocket` |
| `HOME_ASSISTANT_CONFIG_ENTRIES` | `/homeassistant/.storage/core.config_entries` |
| `HOME_ASSISTANT_API_PROXY_PORT` | `8098` |
| `HOME_ASSISTANT_INGRESS_PORT` | `8099` |
| `HOME_ASSISTANT_INGRESS_PEER` | `172.30.32.2`, the only address that may connect |

The MCP server needs the integration "Model Context Protocol Server" in Home Assistant.

## AI keys of Home Assistant

| Integration | Provider in Pi | Models |
| --- | --- | --- |
| `openai_conversation` | OpenAI | Pi's list |
| `anthropic` | Anthropic | Pi's list |
| `google_generative_ai_conversation` | Google | Pi's list |
| `open_router` | OpenRouter | Pi's list |
| `ollama` | Ollama | the models that Home Assistant uses on that server |

- Each provider has the title of its entry and "(Home Assistant)" in its name. Its Settings say that the key is from Home Assistant.
- No API of Home Assistant gives the keys. The plugin reads them from the storage file of the config entries. If the file is missing or has an unknown form, there are no such providers, and the log says why. An entry with an unknown form gives no provider.
- The plugin reads the key from the file for each request. The key goes to the process of that session, in memory, for that request only. Pi stores no copy.
- A new key takes effect at the next request. The plugin looks for added, disabled and removed entries every 10 seconds. No restart is necessary.
- If you delete a provider in Pi, it returns at the next start. To remove it for good, disable or remove the entry in Home Assistant.
- Pi's list is the one in the installed version of Pi Roam. It does not refresh between versions.
- Until you choose a model in Session defaults, Pi Roam offers the first model of the list. With a Google key, this is an expensive Deep Research model. Choose a default first.
- An Ollama address with `localhost` does not work, because the app has a network of its own. An address with a password in it is left out.
- Agents run commands with access to Home Assistant's config folder. So an agent can read the file, and with it the keys.

The plugin has its own kinds of model provider, as Pi Roam's Radius plugin does. The other way is a `models.json` entry with a command that prints the key. Such a provider has the fixed name "OpenAI", so nobody can tell where its key is from. It also permits one key for each integration, and the plugin must then write a file of the device policy.

## Development

Use Node 26.15.1 or later.

```sh
npm install --ignore-scripts
npm run check
npm test
```

`dev/fake-ingress.mjs` stands in for Home Assistant's ingress. `dev/e2e.mjs` runs Pi Roam behind it and opens the page in a headless browser as the owner, as an administrator and as another user. Both need a Home Assistant for tests and a token of its owner in `SUPERVISOR_TOKEN`. The head of each file lists the options. With `--config-entries`, `dev/e2e.mjs` also asks a model with the keys of a real storage file, and checks that Pi stores none of them.

To test the tools with a model of your own server, without cost, copy `dev/models.orin.example.json` and set the address, the model and the path of the key file.
Then run `dev/e2e.mjs` with `--models <your copy> --ask <provider>/<model>`. The model must read a number from Home Assistant and turn a light on, three times each.
The test changes `number.large_range`, `light.bed_light` and `light.ceiling_lights` of Home Assistant's demo integration, and restores them.
