import {
  StyleSheet,
  Text as NativeText,
  type TextProps,
  type TextStyle,
} from "react-native";

const pixelifyFamilyFor = (weight: TextStyle["fontWeight"]) => {
  const numeric =
    weight === "bold"
      ? 700
      : typeof weight === "number"
        ? weight
        : Number.parseInt(weight ?? "400", 10) || 400;

  if (numeric >= 650) return "PixelifySans_700Bold";
  if (numeric >= 550) return "PixelifySans_600SemiBold";
  if (numeric >= 450) return "PixelifySans_500Medium";
  return "PixelifySans_400Regular";
};

/** App-wide text primitive. Individual styles can override the family for headings. */
export function Text({ style, ...props }: TextProps) {
  const flattened = StyleSheet.flatten(style);
  const isHeading = flattened?.fontFamily?.startsWith("Silkscreen_");
  const fontFamily = isHeading
    ? flattened.fontFamily
    : pixelifyFamilyFor(flattened?.fontWeight);

  return (
    <NativeText
      {...props}
      style={[style, { fontFamily, fontWeight: "normal" }]}
    />
  );
}
