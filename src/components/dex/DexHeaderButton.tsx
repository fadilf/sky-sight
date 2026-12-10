import { Pressable } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";

/**
 * Pixelarticons glyphs the shared PixelIcon map doesn't include, drawn from
 * the pack's own SVG paths (24x24 grid).
 */
const PATHS = {
  filter:
    "M11 20H13V22H9V12H11V20ZM15 20H13V12H15V20ZM9 12H7V10H9V12ZM17 12H15V10H17V12ZM7 10H5V8H7V10ZM19 10H17V8H19V10ZM21 8H19V4H5V8H3V2H21V8Z",
  "more-vertical":
    "M15 3v2h-2V3zm0 8v2h-2v-2zm0 8v2h-2v-2zM13 1v2h-2V1zm0 8v2h-2V9zm0 8v2h-2v-2zM11 3v2H9V3zm0 8v2H9v-2zm0 8v2H9v-2zm2-14v2h-2V5zm0 8v2h-2v-2zm0 8v2h-2v-2z",
  // pixelarticons settings-cog (both of its paths).
  settings:
    "M9 0h6v2H9zm6 24H9v-2h6zM0 15V9h2v6zm24-6v6h-2V9zM9 2h2v4H9zm6 20h-2v-4h2zM2 15v-2h4v2zm20-6v2h-4V9zm-9-7h2v4h-2zm-2 20H9v-4h2zM2 11V9h4v2zm20 2v2h-4v-2zM7 4h2v2H7zm10 0h-2v2h2zm0 16h-2v-2h2zM7 20h2v-2H7zM2 2h5v2H2zm20 0h-5v2h5zm0 20h-5v-2h5zM2 22h5v-2H2zM2 2h2v5H2zm20 0h-2v5h2zm0 20h-2v-5h2zM2 22h2v-5H2zM4 7h2v2H4zm16 0h-2v2h2zm0 10h-2v-2h2zM4 17h2v-2H4zm6-9h4v2h-4zm0 6h4v2h-4zm-2-4h2v4H8zm6 0h2v4h-2z",
} as const;

export type DexHeaderIcon = keyof typeof PATHS | "search" | "close";

/** 44pt ghost icon button; `active` tints the glyph yellow (e.g. filter on). */
export function DexHeaderButton({
  icon,
  label,
  onPress,
  active,
  expanded,
}: {
  icon: DexHeaderIcon;
  label: string;
  onPress: () => void;
  active?: boolean;
  expanded?: boolean;
}) {
  const { colors } = useAppTheme();
  const color = active ? colors.yellow : colors.paper;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {icon === "search" || icon === "close" ? (
        <PixelIcon name={icon} size={22} color={color} />
      ) : (
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path d={PATHS[icon]} fill={color} />
        </Svg>
      )}
    </Pressable>
  );
}
