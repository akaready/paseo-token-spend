import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readProjectIcons } from "./server/project-icons";
import { loadQuota, refreshQuota } from "./server/quota";
import { buildReport } from "./server/report";
import { scanNow } from "./server/scan";
import { spendIcons, spendReport, spendSettings } from "./shared/spend";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(spendSettings);

  // The first scan reads every transcript and can take a while, so it runs in the background from the start.
  void scanNow()
    .then(() => loadQuota())
    .then(() => refreshQuota(true));

  server.handle(spendReport, async (input) => {
    const state = await settings.read();
    // A settings document that no longer parses falls back to the defaults rather than blanking the screen.
    const values = state.status === "ready" ? state.values : spendSettings.schema.parse({});
    return buildReport(input, values);
  });
  server.handle(spendIcons, async () => readProjectIcons());

  return () => {};
}
