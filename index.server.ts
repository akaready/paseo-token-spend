import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readProjectIcons } from "./server/project-icons";
import { buildReport } from "./server/report";
import { spendIcons, spendReport, spendSettings } from "./shared/spend";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(spendSettings);

  server.handle(spendReport, async (input) => {
    const state = await settings.read();
    // A settings document that no longer parses falls back to the defaults rather than blanking the screen.
    const values = state.status === "ready" ? state.values : spendSettings.schema.parse({});
    return buildReport(input, values);
  });
  server.handle(spendIcons, async () => readProjectIcons());

  return () => {};
}
