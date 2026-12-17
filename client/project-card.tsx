import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { z } from "zod";
import { Pressable, Text, View, type TextStyle } from "react-native";
import type { spendReport } from "../shared/spend";
import { PROVIDER_NAMES } from "../shared/spend";
import { percent, tokens, usd } from "./format";
import { BUTTON_WEB, Hover, tint } from "./parts";
import { ProjectIcon } from "./project-icon";
import { shade } from "./share-bar";

export type ReportProject = z.output<typeof spendReport.output>["projects"][number];

const NUMBERS: TextStyle = { fontVariant: ["tabular-nums"] };

/** One project: icon, name, dollars, its share of the period and what it is made of. A tap lists its workspaces. */
export function ProjectCard({
  theme,
  project,
  icon,
  open,
  compact,
  estimated,
  onToggle,
}: {
  theme: PluginTheme;
  project: ReportProject;
  icon: string | null;
  open: boolean;
  compact: boolean;
  /** Whether the dollars are estimates, shown with a "~". */
  estimated: boolean;
  onToggle(): void;
}) {
  const { colors } = theme;
  const meta = { color: colors.foregroundMuted, fontSize: 12 };
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, overflow: "hidden" }}>
      <Hover>
        {(hovered) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={project.name}
            accessibilityState={{ expanded: open }}
            onPress={onToggle}
            style={[
              { paddingHorizontal: 14, paddingVertical: 16, gap: 10, minHeight: compact ? 44 : undefined, backgroundColor: hovered ? tint(colors.foreground, 0.03, colors.surface1) : "transparent" },
              BUTTON_WEB,
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <ProjectIcon theme={theme} uri={icon} size={20} />
              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {project.name}
              </Text>
              <Text style={[NUMBERS, { color: colors.foreground, fontSize: 14, fontWeight: "600" }]}>{usd(project.usd, estimated)}</Text>
              <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
            </View>
            <View style={{ height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: tint(colors.foreground, 0.08, colors.surface2) }}>
              <View style={{ width: `${Math.max(1, Math.round(project.share * 100))}%`, height: 4, borderRadius: 2, backgroundColor: shade(theme, 1) }} />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6 }}>
              <Text style={[NUMBERS, meta, { color: colors.foreground, fontWeight: "600" }]}>{percent(project.share)}</Text>
              <Text style={[NUMBERS, meta]}>{tokens(project.tokens)} tokens</Text>
              {project.byProvider.map((entry) => (
                <View key={entry.provider} style={{ height: 20, justifyContent: "center", paddingHorizontal: 6, borderRadius: 6, backgroundColor: colors.surface2 }}>
                  <Text style={[NUMBERS, { color: colors.foregroundMuted, fontSize: 11.5 }]}>
                    {PROVIDER_NAMES[entry.provider]} {usd(entry.usd, estimated)}
                  </Text>
                </View>
              ))}
            </View>
          </Pressable>
        )}
      </Hover>
      {open
        ? project.workspaces.map((workspace) => (
            <View
              key={workspace.workspaceId ?? "other"}
              style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10, minHeight: compact ? 44 : undefined, borderTopWidth: 1, borderTopColor: colors.border }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={{ color: workspace.archived ? colors.foregroundMuted : colors.foreground, fontSize: 12.5 }}>
                  {workspace.name}
                </Text>
                <Text numberOfLines={1} style={[NUMBERS, meta]}>
                  {[workspace.branch && workspace.branch !== workspace.name ? workspace.branch : null, workspace.archived ? "Archived" : null, `${tokens(workspace.tokens)} tokens`]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <Text style={[NUMBERS, meta]}>{percent(workspace.share)}</Text>
              <Text style={[NUMBERS, { color: colors.foreground, fontSize: 12.5, fontWeight: "500", minWidth: 52, textAlign: "right" }]}>{usd(workspace.usd, estimated)}</Text>
            </View>
          ))
        : null}
    </View>
  );
}
