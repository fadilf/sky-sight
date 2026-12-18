import { useState, type ReactNode } from "react";
import { TextInput, View, type TextInputProps } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { mix } from "../../theme/retro";
import { PixelIcon } from "../PixelIcon";
import { Text, typeStyle } from "../RetroText";
import { BORDER, headingText, TYPE } from "./tokens";

/** Single-line text field. `invalid` draws the error border. */
export function Input({
  invalid,
  style,
  editable = true,
  multiline,
  ...props
}: TextInputProps & { invalid?: boolean }) {
  const { colors } = useAppTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={colors.muted}
      selectionColor={colors.yellow}
      editable={editable}
      multiline={multiline}
      aria-invalid={invalid}
      {...props}
      onFocus={(e) => {
        setFocused(true);
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        props.onBlur?.(e);
      }}
      style={[
        typeStyle(TYPE.body),
        {
          minHeight: multiline ? 96 : 48,
          paddingHorizontal: 12,
          paddingVertical: multiline ? 10 : 0,
          textAlignVertical: multiline ? "top" : "center",
          color: colors.white,
          backgroundColor: colors.panel,
          borderWidth: BORDER,
          borderColor: invalid ? colors.red : focused ? colors.sky : colors.ink,
          opacity: editable ? 1 : 0.6,
        },
        style,
      ]}
    />
  );
}

/** Multi-line text field. */
export function Textarea(props: TextInputProps & { invalid?: boolean }) {
  return <Input multiline {...props} />;
}

/** Field label in Sky Anvil caps. Pass `nativeID` and point the input's `accessibilityLabelledBy` at it. */
export function Label({ children, nativeID }: { children: string; nativeID?: string }) {
  const { colors } = useAppTheme();
  return (
    <Text nativeID={nativeID} style={headingText(TYPE.label, colors.paper)}>
      {children}
    </Text>
  );
}

/** Label, control, and an optional hint or error message underneath. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      {label ? <Label>{label}</Label> : null}
      {children}
      {error ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }} accessibilityLiveRegion="polite">
          <PixelIcon name="warning-diamond" size={14} color={mix(colors.red, colors.white, 0.3)} />
          <Text style={{ flexShrink: 1, fontSize: TYPE.body, color: mix(colors.red, colors.white, 0.3) }}>{error}</Text>
        </View>
      ) : hint ? (
        <Text style={{ fontSize: TYPE.body, color: colors.muted }}>{hint}</Text>
      ) : null}
    </View>
  );
}
