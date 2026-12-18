import { Pressable, View } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";
import { Text } from "../RetroText";
import { BORDER, MIN_TOUCH, TYPE } from "./tokens";

/** Checkbox with its label; the whole row is the touch target. */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={() => onCheckedChange(!checked)}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      style={{ minHeight: MIN_TOUCH, flexDirection: "row", alignItems: "center", gap: 12, opacity: disabled ? 0.5 : 1 }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: checked ? colors.yellow : colors.background,
          borderWidth: BORDER,
          borderColor: checked ? colors.ink : colors.panelLight,
        }}
      >
        {checked ? <PixelIcon name="check" size={16} color={colors.ink} /> : null}
      </View>
      <Text style={{ flexShrink: 1, fontSize: TYPE.body, color: colors.white }}>{label}</Text>
    </Pressable>
  );
}

export type RadioOption<T extends string> = { value: T; label: string; disabled?: boolean };

/** Single choice from a short list. */
export function RadioGroup<T extends string>({
  value,
  onValueChange,
  options,
  accessibilityLabel,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: RadioOption<T>[];
  accessibilityLabel?: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onValueChange(o.value)}
            disabled={o.disabled}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: selected, disabled: !!o.disabled }}
            style={{ minHeight: MIN_TOUCH, flexDirection: "row", alignItems: "center", gap: 12, opacity: o.disabled ? 0.5 : 1 }}
          >
            <View
              style={{
                width: 24,
                height: 24,
                padding: 4,
                borderWidth: 4,
                borderColor: selected ? colors.yellow : colors.panelLight,
                backgroundColor: colors.background,
              }}
            >
              {selected ? <View style={{ flex: 1, backgroundColor: colors.yellow }} /> : null}
            </View>
            <Text style={{ flexShrink: 1, fontSize: TYPE.body, color: colors.white }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** On/off toggle with its label on the left. */
export function Switch({
  value,
  onValueChange,
  label,
  disabled,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={{ minHeight: MIN_TOUCH, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, opacity: disabled ? 0.5 : 1 }}
    >
      <Text style={{ flexShrink: 1, fontSize: TYPE.body, color: colors.white }}>{label}</Text>
      <View
        style={{
          width: 52,
          height: 28,
          padding: 3,
          alignItems: value ? "flex-end" : "flex-start",
          backgroundColor: value ? colors.yellow : colors.background,
          borderWidth: BORDER,
          borderColor: value ? colors.ink : colors.panelLight,
        }}
      >
        <View style={{ width: 16, height: 16, backgroundColor: value ? colors.ink : colors.muted }} />
      </View>
    </Pressable>
  );
}
