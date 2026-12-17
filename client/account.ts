import { getPaseoClient, useHosts, useRpc } from "@getpaseo/plugin/client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useRef } from "react";
import { buildReport, type ReportInput } from "../shared/rollup";
import { allPages, mergeHosts, SNAPSHOT_KEY, snapshotSchema } from "../shared/snapshot";
import { spendRaw } from "../shared/spend";

const TIMEOUT_MS = 8_000;

/** One other host's published snapshot, or null when it is unreachable, has no Spend, or has not published yet. */
async function readSnapshot(serverId: string) {
  const read = (async () => {
    const entries = await allPages((page) => getPaseoClient(serverId).workspaces.list({ page }));
    for (const entry of entries) {
      const parsed = snapshotSchema.safeParse(entry.metadata?.[SNAPSHOT_KEY]);
      if (parsed.success) return parsed.data;
    }
    return null;
  })();
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS));
  return Promise.race([read, timeout]).catch(() => null);
}

/**
 * The report for the whole account: this host's own data from its Spend, and every other configured host's from the
 * snapshot it keeps on one of its workspaces. `partial` is true when a host could not be counted.
 */
export function useAccountReport(ownId: string, input: ReportInput) {
  const read = useRpc(spendRaw);
  const hosts = useHosts();
  const others = hosts.filter((host) => host.serverId !== ownId);
  // A refresh asks the daemon to rescan now rather than when its last scan is 30 seconds old, for the next read only.
  const skipCache = useRef(false);
  const own = useQuery({
    queryKey: ["spend-raw"],
    queryFn: () => {
      const refresh = skipCache.current;
      skipCache.current = false;
      return read({ refresh });
    },
    refetchInterval: (current) => (current.state.data?.scan.scanning ? 3_000 : 60_000),
    placeholderData: keepPreviousData,
  });
  const remote = useQuery({
    queryKey: ["spend-snapshots", others.map((host) => `${host.serverId}:${host.status}`).join(",")],
    queryFn: () => Promise.all(others.map((host) => (host.status === "online" ? readSnapshot(host.serverId) : Promise.resolve(null)))),
    enabled: others.length > 0,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

  const merged = useMemo(() => {
    if (!own.data) return null;
    const result = mergeHosts(own.data, remote.data ?? []);
    // Until the other hosts have answered, they are not counted.
    return { ...result, partial: result.partial || (others.length > 0 && !remote.data) };
  }, [own.data, remote.data, others.length]);
  const report = useMemo(() => (merged ? buildReport(merged.raws, input) : null), [merged, input.period, input.offset, input.provider]);

  return {
    report,
    partial: merged?.partial ?? false,
    isError: own.isError,
    isFetching: own.isFetching || remote.isFetching,
    refresh() {
      skipCache.current = true;
      void own.refetch();
      void remote.refetch();
    },
  };
}
