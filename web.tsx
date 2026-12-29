// The plugin's page: the Settings of its model providers, and its texts (the server sends only their keys).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { HomeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { AI_KINDS } from "./ai-kinds.ts";
import { AiSettings, AiStatus, SETTINGS_READ, STATUS_READ } from "./ai-settings.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	for (const { name, Kind } of AI_KINDS)
		thingPage(self, Kind, {
			title: messages.message("aiKind", name),
			icon: HomeIcon,
			views: [],
			settings: { component: AiSettings, read: SETTINGS_READ },
			status: { component: AiStatus, read: STATUS_READ },
		});
	self.contribute(Translations, messages.translations);
});
