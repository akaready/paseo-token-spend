import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { ScrollView, SettingsCard, SettingsInput, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Text } from "react-native";
import { spendSettings, type SpendSettings } from "../shared/spend";

const DAYS = Array.from({ length: 28 }, (_, at) => ({ label: String(at + 1), value: String(at + 1) }));

export function SpendSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(spendSettings);
  // Typing saves after a pause, against the revision of the last save.
  const latest = useRef(settings);
  latest.current = settings;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  if (settings.status !== "ready") {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, padding: 16 }}>
        {settings.status === "loading" ? "Reading settings" : "Could not read this plugin's settings"}
      </Text>
    );
  }
  const values = settings.values;
  const save = (change: (current: SpendSettings) => SpendSettings) => {
    const current = latest.current;
    if (current.status === "ready") void current.save(change(current.values), current.revision);
  };
  const plan = (provider: "claude" | "codex") => (text: string) => {
    const price = Number(text.trim());
    if (!Number.isFinite(price) || price < 0 || text.trim() === "") return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save((current) => ({ ...current, plans: { ...current.plans, [provider]: price } })), 600);
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <SettingsSection title="Plans">
        <SettingsCard>
          <SettingsInput label="Claude ($ per month)" initialValue={String(values.plans.claude)} onChangeText={plan("claude")} error={settings.saveError} />
          <SettingsInput label="Codex ($ per month)" initialValue={String(values.plans.codex)} onChangeText={plan("codex")} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Month">
        <SettingsCard>
          <SettingsSelect
            label="Starts on day"
            value={String(values.cycleDay)}
            options={DAYS}
            onValueChange={(day) => save((current) => ({ ...current, cycleDay: Number(day) }))}
            disabled={settings.saving}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
