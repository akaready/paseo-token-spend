import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readProjectIcons } from "./server/project-icons";
import { loadQuota, refreshQuota } from "./server/quota";
import { buildRaw } from "./server/report";
import { publishSnapshot, republish } from "./server/publish";
import { scanNow } from "./server/scan";
import { spendIcons, spendRaw, spendSettings } from "./shared/spend";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(spendSettings);
  // A settings document that no longer parses falls back to the defaults rather than blanking the screen.
  const current = async () => {
    const state = await settings.read();
    return state.status === "ready" ? state.values : spendSettings.schema.parse({});
  };

  // The first scan reads every transcript and can take a while, so it runs in the background from the start.
  void scanNow()
    .then(() => loadQuota())
    .then(() => refreshQuota(true))
    .then(() => republish(current));

  server.handle(spendRaw, async (input, { paseo }) => {
    const raw = await buildRaw(await current(), input.refresh);
    publishSnapshot(paseo, current);
    return raw;
  });
  server.handle(spendIcons, async () => readProjectIcons());

  // Agents finishing turns is when usage changes, and the only background moment a plugin gets the host's API.
  const removeTurn = server.addHook("agent.turn.after", async (_event, { paseo }) => {
    publishSnapshot(paseo, current);
  });
  const timer = setInterval(() => republish(current), 5 * 60_000);

  return () => {
    clearInterval(timer);
    removeTurn();
  };
}
