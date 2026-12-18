import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon, type PixelIconName } from "../PixelIcon";
import { Text } from "../RetroText";
import { BORDER, hardShadow, headingText, TYPE } from "./tokens";

export type ButtonVariant = "default" | "secondary" | "destructive" | "outline" | "ghost" | "link";
export type ButtonSize = "sm" | "default" | "lg" | "icon";

const HEIGHT: Record<ButtonSize, number> = { sm: 44, default: 48, lg: 56, icon: 48 };
const LABEL: Record<ButtonSize, number> = { sm: TYPE.small, default: TYPE.heading, lg: TYPE.title, icon: TYPE.heading };

/**
 * Pixel button. `default` is the yellow primary action; `outline` and `ghost` are quieter;
 * `link` is underlined text. Icon-only buttons (`size="icon"`) need `accessibilityLabel`.
 */
export function Button({
  label,
  onPress,
  variant = "default",
  size = "default",
  icon,
  disabled,
  accessibilityLabel,
  style,
}: {
  label?: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: PixelIconName;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const filled = variant === "default" || variant === "secondary" || variant === "destructive";
  const bg =
    variant === "default" ? colors.yellow
      : variant === "secondary" ? colors.panel
        : variant === "destructive" ? colors.red
          : "transparent";
  const fg =
    variant === "default" || variant === "destructive" ? colors.ink
      : variant === "secondary" ? colors.white
        : variant === "link" ? colors.yellow
          : colors.paper;
  const border =
    filled ? colors.ink : variant === "outline" ? colors.panelLight : "transparent";

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={variant === "link" ? "link" : "button"}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        {
          minHeight: HEIGHT[size],
          minWidth: size === "icon" ? HEIGHT.icon : undefined,
          paddingHorizontal: size === "icon" ? 0 : variant === "link" ? 4 : size === "lg" ? 24 : size === "sm" ? 12 : 16,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          backgroundColor: bg,
          borderWidth: BORDER,
          borderColor: border,
          opacity: disabled ? 0.5 : 1,
        },
        filled && hardShadow(colors.ink, pressed ? 1 : 3),
        filled && pressed && { transform: [{ translateX: 2 }, { translateY: 2 }] },
        !filled && pressed && variant !== "link" && { backgroundColor: colors.panel },
        style,
      ]}
    >
      {icon ? <PixelIcon name={icon} size={size === "lg" ? 22 : 18} color={fg} /> : null}
      {label && size !== "icon" ? (
        <View style={variant === "link" ? { borderBottomWidth: 2, borderColor: fg, paddingBottom: 2 } : undefined}>
          <Text style={headingText(LABEL[size], fg)}>{label}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
