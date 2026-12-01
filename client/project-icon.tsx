import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Image } from "react-native";

/** A project's own icon (a data URI), or the neutral one when it has none. */
export function ProjectIcon({ theme, uri, size }: { theme: PluginTheme; uri: string | null; size: number }) {
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size >= 16 ? 4 : 3 }} />
  ) : (
    <Icon name="FolderGit2" size={size - 1} color={theme.colors.foregroundMuted} />
  );
}
