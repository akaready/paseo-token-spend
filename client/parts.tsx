import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";

/** A theme color at some opacity, which lightens or darkens any surface for hover and press. */
export function tint(color: string, alpha: number, fallback: string) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return fallback;
  return `${color}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** Web-only CSS that React Native's style types do not list: a pointer, and a 120ms color change. */
export const BUTTON_WEB = {
  cursor: "pointer",
  transitionProperty: "background-color, opacity",
  transitionDuration: "120ms",
} as unknown as ViewStyle;

/**
 * Hover goes on a plain View with pointer events and press on a Pressable inside it. That is
 * Paseo's own pattern, and it reaches the iPad's trackpad; Pressable's `hovered` does not.
 */
export function Hover({
  children,
  style,
}: {
  children: (hovered: boolean) => ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <View style={style} onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {children(hovered)}
    </View>
  );
}

/** A row of options with one chosen, as in Paseo's own segmented controls. */
export function Segmented<Key extends string>({
  theme,
  items,
  value,
  onChange,
  style,
  height = 30,
  fontSize = 12,
}: {
  theme: PluginTheme;
  items: readonly { key: Key; label: string }[];
  /** The whole control's height. */
  height?: number;
  fontSize?: number;
  value: Key;
  onChange(key: Key): void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = theme;
  return (
    <View
      accessibilityRole="radiogroup"
      style={[{ flexDirection: "row", height, padding: 2, gap: 2, borderRadius: 8, backgroundColor: colors.surface2 }, style]}
    >
      {items.map((item) => {
        const on = item.key === value;
        return (
          <Hover key={item.key} style={{ flex: 1, minWidth: 0 }}>
            {(hovered) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={item.label}
                onPress={() => onChange(item.key)}
                style={[
                  {
                    flex: 1,
                    paddingHorizontal: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: on ? colors.border : "transparent",
                    backgroundColor: on ? colors.surface0 : hovered ? tint(colors.foreground, 0.05, colors.surface2) : "transparent",
                  },
                  BUTTON_WEB,
                ]}
              >
                <Text numberOfLines={1} style={{ color: on || hovered ? colors.foreground : colors.foregroundMuted, fontSize }}>
                  {item.label}
                </Text>
              </Pressable>
            )}
          </Hover>
        );
      })}
    </View>
  );
}

/** A square icon button: 28 on a wide layout, 40 (with a 44 touch target) on a phone. */
export function IconButton({
  theme,
  icon,
  label,
  large = false,
  disabled = false,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  large?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const { colors } = theme;
  return (
    <Hover>
      {(hovered) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled }}
          disabled={disabled}
          hitSlop={large ? 2 : undefined}
          onPress={onPress}
          style={[
            {
              width: large ? 40 : 28,
              height: large ? 40 : 28,
              borderRadius: large ? 10 : 7,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: hovered && !disabled ? tint(colors.foreground, 0.07, colors.surface2) : "transparent",
              opacity: disabled ? 0.35 : 1,
            },
            BUTTON_WEB,
          ]}
        >
          <Icon name={icon} size={large ? 20 : 16} color={hovered && !disabled ? colors.foreground : colors.foregroundMuted} />
        </Pressable>
      )}
    </Hover>
  );
}
