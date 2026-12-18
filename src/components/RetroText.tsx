import { createContext, useContext } from "react";
import {
  StyleSheet,
  Text as NativeText,
  type TextProps,
  type TextStyle,
} from "react-native";
import { FONT_FAMILIES, TYPE_SCALE } from "../theme/retro";

const DEFAULT_SIZE = 14;
const NestedText = createContext(false);

const isBold = (weight: TextStyle["fontWeight"]) => {
  const numeric =
    weight === "bold"
      ? 700
      : typeof weight === "number"
        ? weight
        : Number.parseInt(weight ?? "400", 10) || 400;
  return numeric >= 550;
};

/** Converts type units (see TYPE_SCALE) to the size the Sky faces render at. */
export const scaleType = (units: number) => Math.round(units * TYPE_SCALE * 2) / 2;

/**
 * Text font props for places that can't use `Text` (TextInput, navigator options).
 * Takes type units like any other style in the app.
 */
export function typeStyle(
  units: number,
  opts: { heading?: boolean; bold?: boolean } = {},
): Pick<TextStyle, "fontFamily" | "fontWeight" | "fontSize"> {
  return {
    fontFamily: opts.heading
      ? FONT_FAMILIES.heading
      : opts.bold
        ? FONT_FAMILIES.bodyBold
        : FONT_FAMILIES.body,
    fontWeight: "normal",
    fontSize: scaleType(units),
  };
}

/**
 * App-wide text primitive. Body text uses Sky Log (bold from fontWeight >= 550); a style
 * with `headingFont` uses Sky Anvil. Sizes are type units, converted here.
 */
export function Text({ style, ...props }: TextProps) {
  const nested = useContext(NestedText);
  const flat = StyleSheet.flatten(style) ?? {};
  const heading = flat.fontFamily === FONT_FAMILIES.heading;
  const fontFamily = heading
    ? FONT_FAMILIES.heading
    : isBold(flat.fontWeight)
      ? FONT_FAMILIES.bodyBold
      : FONT_FAMILIES.body;

  const units = flat.fontSize ?? (nested ? undefined : DEFAULT_SIZE);
  const fontSize = units === undefined ? undefined : scaleType(units);
  const size: TextStyle = fontSize === undefined ? {} : { fontSize };
  if (flat.lineHeight !== undefined && fontSize !== undefined) {
    // Keep the original spacing, but never set lines tighter than the face itself.
    size.lineHeight = Math.max(flat.lineHeight * 1.1, fontSize * (heading ? 1 : 0.92));
  }
  if (flat.letterSpacing !== undefined) size.letterSpacing = flat.letterSpacing * (heading ? 0.5 : 1);

  return (
    <NestedText.Provider value>
      <NativeText {...props} style={[style, { fontFamily, fontWeight: "normal" }, size]} />
    </NestedText.Provider>
  );
}
