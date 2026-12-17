import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { spendIcons, spendReport, type Period } from "../shared/spend";
import { tokens, usd } from "./format";
import { History } from "./history";
import { IconButton, Segmented, tint } from "./parts";
import { ProjectCard } from "./project-card";
import { ShareBar, shade } from "./share-bar";

type ProviderFilter = "all" | "claude" | "codex";

const PERIOD_ITEMS = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
] as const;
const PROVIDER_ITEMS = [
  { key: "all", label: "All" },
  { key: "claude", label: "Claude" },
  { key: "codex", label: "Codex" },
] as const;

/** Paseo's phone header row: the screen's buttons are drawn into its empty right end. */
const PHONE_HEADER = 56;
/** Projects that get their own part of the summary bar; the rest share one. */
const BAR_PROJECTS = 5;

export function SpendScreen({ theme, layout }: PluginScreenProps) {
  const { colors } = theme;
  const compact = layout.compact;
  const [period, setPeriod] = useState<Period>("month");
  const [offset, setOffset] = useState(0);
  const [provider, setProvider] = useState<ProviderFilter>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const read = useRpc(spendReport);
  const readIcons = useRpc(spendIcons);
  // A refresh asks the daemon to rescan now rather than when its last scan is 30 seconds old, for the next read only.
  const skipCache = useRef(false);
  const query = useQuery({
    queryKey: ["spend", period, offset, provider],
    queryFn: () => {
      const refresh = skipCache.current;
      skipCache.current = false;
      return read({ period, offset, provider, refresh });
    },
    refetchInterval: (current) => (current.state.data?.scan.scanning ? 3_000 : 60_000),
    placeholderData: keepPreviousData,
  });
  const icons = useQuery({ queryKey: ["spend-icons"], queryFn: () => readIcons({}), staleTime: 300_000 }).data?.icons ?? {};
  const report = query.data;

  const refresh = () => {
    skipCache.current = true;
    void query.refetch();
  };
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const periodControl = (
    <Segmented
      theme={theme}
      height={compact ? 44 : 28}
      fontSize={compact ? 14 : 12}
      style={compact ? undefined : { width: 150 }}
      items={PERIOD_ITEMS}
      value={period}
      onChange={(next) => {
        setPeriod(next);
        setOffset(0);
      }}
    />
  );
  const providerControl = (
    <Segmented<ProviderFilter>
      theme={theme}
      height={compact ? 44 : 28}
      fontSize={compact ? 14 : 12}
      style={compact ? undefined : { width: 210 }}
      items={PROVIDER_ITEMS}
      value={provider}
      onChange={setProvider}
    />
  );
  const navigation = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 10 : 4, justifyContent: compact ? "space-between" : undefined }}>
      <IconButton theme={theme} icon="ChevronLeft" label="Previous period" large={compact} onPress={() => setOffset((value) => value - 1)} />
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: compact ? 16 : 14, fontWeight: compact ? "600" : "500", textAlign: "center", minWidth: compact ? 0 : 150, flexShrink: 1 }}>
        {report?.label ?? ""}
      </Text>
      <IconButton theme={theme} icon="ChevronRight" label="Next period" large={compact} disabled={offset >= 0} onPress={() => setOffset((value) => Math.min(0, value + 1))} />
    </View>
  );
  const refreshButton = <IconButton theme={theme} icon="RotateCw" label="Refresh" large={compact} disabled={query.isFetching} onPress={refresh} />;

  const barProjects = report ? report.projects.slice(0, BAR_PROJECTS) : [];
  const barOther = report ? report.projects.slice(BAR_PROJECTS).reduce((sum, project) => sum + project.share, 0) : 0;
  const planTotal = report ? report.providers.reduce((sum, entry) => sum + entry.planUsd, 0) : 0;
  const barUnspent = planTotal > 0 && report ? report.providers.reduce((sum, entry) => sum + entry.unspentUsd, 0) / planTotal : 0;
  const unspentColor = tint(colors.foreground, 0.1, colors.surface2);
  const estimated = report ? !report.measured : false;
  const scan = report?.scan;
  const card = { borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 };
  const heading = { color: colors.foreground, fontSize: 16, fontWeight: "600" as const };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      {compact ? null : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 8, columnGap: 12, paddingHorizontal: 24, paddingTop: 16 }}>
          {periodControl}
          {navigation}
          <View style={{ flex: 1 }} />
          {providerControl}
          {refreshButton}
        </View>
      )}
      {report ? (
        <ScrollView contentContainerStyle={{ paddingHorizontal: compact ? 16 : 24, paddingTop: 16, paddingBottom: 32, gap: 16 }}>
          {compact ? (
            <View style={{ gap: 12 }}>
              {periodControl}
              {navigation}
              {providerControl}
            </View>
          ) : null}
          <View style={[card, { paddingHorizontal: 14, paddingVertical: 16, gap: 14 }]}>
            {scan?.scanning && scan.filesTotal > 0 ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontVariant: ["tabular-nums"] }}>
                Scanning {scan.filesDone.toLocaleString("en-US")} of {scan.filesTotal.toLocaleString("en-US")} files
              </Text>
            ) : null}
            {report.providers.map((entry) => (
              <View key={entry.provider} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2 }}>
                <Text style={[heading, { fontVariant: ["tabular-nums"] }]}>
                  {usd(entry.usedUsd, !entry.measured)} of {usd(entry.planUsd)} used
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{entry.plan}</Text>
                <View style={{ flex: 1 }} />
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                  {tokens(entry.tokens)} tokens
                </Text>
              </View>
            ))}
            {report.projects.length > 0 || barUnspent > 0 ? (
              <>
                <ShareBar
                  theme={theme}
                  parts={[...barProjects.map((project, rank) => ({ key: project.projectId ?? "outside", value: project.share, rank })), { key: "other", value: barOther, rank: BAR_PROJECTS }, { key: "unspent", value: barUnspent, rank: 0, color: unspentColor }]}
                />
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6 }}>
                  {barProjects.map((project, rank) => (
                    <View key={project.projectId ?? "outside"} style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: shade(theme, rank) }} />
                      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, flexShrink: 1 }}>
                        {project.name}
                      </Text>
                    </View>
                  ))}
                  {barOther > 0 ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: shade(theme, BAR_PROJECTS) }} />
                      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Other</Text>
                    </View>
                  ) : null}
                  {barUnspent > 0 ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: unspentColor }} />
                      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Unspent</Text>
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
          </View>

          {report.projects.length === 0 ? (
            <View style={[card, { alignItems: "center", paddingVertical: 32, paddingHorizontal: 16 }]}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12.5 }}>No usage in {report.label}</Text>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {report.projects.map((project) => {
                const key = project.projectId ?? "outside";
                return (
                  <ProjectCard
                    key={key}
                    theme={theme}
                    project={project}
                    icon={project.projectId ? (icons[project.projectId] ?? null) : null}
                    open={open.has(key)}
                    compact={compact}
                    estimated={estimated}
                    onToggle={() => toggle(key)}
                  />
                );
              })}
            </View>
          )}

          <Text style={[heading, { marginTop: 8 }]}>History</Text>
          <History theme={theme} entries={report.history} current={offset} compact={compact} onPick={setOffset} />
        </ScrollView>
      ) : query.isError ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
          <Text style={{ color: tint(colors.foreground, 0.7, colors.foregroundMuted), fontSize: 12.5 }}>Could not read your usage</Text>
        </View>
      ) : (
        <Loading />
      )}
      {compact ? (
        <View pointerEvents="box-none" style={{ position: "absolute", top: -PHONE_HEADER, right: 8, height: PHONE_HEADER, flexDirection: "row", alignItems: "center" }}>
          {refreshButton}
        </View>
      ) : null}
    </View>
  );
}
