import type { PluginTheme } from "@getpaseo/plugin";
import { View } from "react-native";
import { tint } from "./parts";

const SHADES = [0.85, 0.62, 0.45, 0.32, 0.22, 0.14];

/** The nth share's color: the foreground at a lower opacity each rank, so the bar needs no color of its own. */
export function shade(theme: PluginTheme, rank: number): string {
  return tint(theme.colors.foreground, SHADES[Math.min(rank, SHADES.length - 1)]!, theme.colors.surface2);
}

/** A bar split into shares, in order; `rank` picks each part's shade. */
export function ShareBar({
  theme,
  parts,
  height = 10,
}: {
  theme: PluginTheme;
  /** `color` replaces the rank's shade. */
  parts: readonly { key: string; value: number; rank: number; color?: string }[];
  height?: number;
}) {
  return (
    <View style={{ flexDirection: "row", height, borderRadius: height / 2, overflow: "hidden", backgroundColor: tint(theme.colors.foreground, 0.08, theme.colors.surface2) }}>
      {parts
        .filter((part) => part.value > 0)
        .map((part, at) => (
          <View key={part.key} style={{ flex: part.value, minWidth: 2, marginLeft: at === 0 ? 0 : 2, backgroundColor: part.color ?? shade(theme, part.rank) }} />
        ))}
    </View>
  );
}
