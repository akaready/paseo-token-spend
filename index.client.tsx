import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { SpendScreen } from "./client/screen";
import { SpendSettingsScreen } from "./client/settings";
import { SCREEN_ID } from "./shared/spend";

function SpendItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="ChartPie" active={currentScreen?.screenId === SCREEN_ID} onPress={() => openScreen({ screenId: SCREEN_ID })} />;
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: SCREEN_ID, title: "Spend", Component: SpendScreen });
  const removeItem = client.addSidebarHeaderItem({ id: SCREEN_ID, title: "Spend", Component: SpendItem });
  const removeCommand = client.addCommandCenterItem({
    id: "open-spend",
    title: "Open Spend",
    icon: "ChartPie",
    keywords: ["spend", "usage", "tokens", "cost", "plan"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: SCREEN_ID });
    },
  });
  const removeSettings = client.addSettingsScreen({ id: "settings", title: "Spend", icon: "ChartPie", Component: SpendSettingsScreen });
  return () => {
    removeSettings();
    removeCommand();
    removeItem();
    removeScreen();
  };
}
