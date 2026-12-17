import type { PluginTheme } from "@getpaseo/plugin";
import type { z } from "zod";
import { Pressable, Text, View } from "react-native";
import type { reportSchema } from "../shared/spend";
import { planUsd, usd } from "./format";
import { BUTTON_WEB, Hover, tint } from "./parts";
import { shade } from "./share-bar";

type Entry = z.output<typeof reportSchema>["history"][number];

const BAR_HEIGHT = 96;

/** The last periods as columns, each split by its top projects. A tap jumps to that period. */
export function History({
  theme,
  entries,
  current,
  compact,
  onPick,
}: {
  theme: PluginTheme;
  entries: readonly Entry[];
  /** The offset of the period on screen. */
  current: number;
  compact: boolean;
  onPick(offset: number): void;
}) {
  const { colors } = theme;
  const highest = Math.max(...entries.map((entry) => Math.max(entry.usedUsd, entry.planUsd)), 0.01);
  return (
    <View style={{ flexDirection: "row", gap: compact ? 4 : 8, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
      {entries.map((entry) => {
        const on = entry.offset === current;
        const parts = [
          { key: "unspent", value: Math.max(0, entry.planUsd - entry.usedUsd), rank: 0, color: tint(colors.foreground, 0.08, colors.surface2) },
          ...entry.top.map((row, rank) => ({ key: `${row.projectId ?? "outside"}`, value: row.usd, rank, color: shade(theme, rank) })),
          { key: "other", value: entry.otherUsd, rank: 3, color: shade(theme, 3) },
        ];
        return (
          <Hover key={entry.offset} style={{ flex: 1, minWidth: 0 }}>
            {(hovered) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${entry.label}, ${usd(entry.usedUsd, !entry.measured)} of ${planUsd(entry.planUsd)}`}
                accessibilityState={{ selected: on }}
                onPress={() => onPick(entry.offset)}
                style={[
                  {
                    alignItems: "stretch",
                    gap: 6,
                    paddingVertical: 8,
                    paddingHorizontal: 4,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: on ? colors.border : "transparent",
                    backgroundColor: on ? colors.surface0 : hovered ? tint(colors.foreground, 0.04, colors.surface1) : "transparent",
                  },
                  BUTTON_WEB,
                ]}
              >
                <Text numberOfLines={1} style={{ textAlign: "center", color: on ? colors.foreground : colors.foregroundMuted, fontSize: 11.5, fontWeight: on ? "600" : "400", fontVariant: ["tabular-nums"] }}>
                  {usd(entry.usedUsd, !entry.measured)}
                </Text>
                <View style={{ height: BAR_HEIGHT, justifyContent: "flex-end", alignItems: "center" }}>
                  <View style={{ width: compact ? 22 : 32, height: Math.max(2, (Math.max(entry.usedUsd, entry.planUsd) / highest) * BAR_HEIGHT), borderRadius: 4, overflow: "hidden", flexDirection: "column" }}>
                    {parts
                      .filter((part) => part.value > 0)
                      .map((part) => (
                        <View key={part.key} style={{ flex: part.value, minHeight: 1, backgroundColor: part.color }} />
                      ))}
                  </View>
                </View>
                <Text numberOfLines={1} style={{ textAlign: "center", color: on ? colors.foreground : colors.foregroundMuted, fontSize: 11.5 }}>
                  {entry.label}
                </Text>
              </Pressable>
            )}
          </Hover>
        );
      })}
    </View>
  );
}
