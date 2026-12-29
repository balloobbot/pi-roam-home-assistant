// Its own module, so that every file can declare a name without an import cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const homeAssistantPlugin = plugin("home-assistant");
