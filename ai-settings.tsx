// The Settings of a model provider whose key is in Home Assistant.

import { Stack, Text } from "@earendil-works/elanor-react";
import { RowList, type ThingSettingsProps, useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import type { AiKind } from "./ai-kinds.ts";
import { messages } from "./messages.ts";

export const STATUS_READ = ["info"] as const;
export const SETTINGS_READ = ["info", "models", "promptCache"] as const;

export function AiStatus({ held }: ThingSettingsProps<AiKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	return <Text>{t(held.data.info.status === "signedIn" ? "aiStatus" : "aiGone")}</Text>;
}

export function AiSettings({ thing, held, readOnly }: ThingSettingsProps<AiKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, promptCache } = held.data;
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ValueRow label={t("aiSource")} value={t("aiSourceValue")} />
			</RowList>
			<Text>{t("aiHint")}</Text>
			<PromptCacheSettings
				promptCache={promptCache}
				provider={thing}
				set={readOnly ? undefined : held.can.manage?.setPromptCache}
			/>
		</Stack>
	);
}
