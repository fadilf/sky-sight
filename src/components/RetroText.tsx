import { createContext, useContext } from "react";
import {
  StyleSheet,
  Text as NativeText,
  type TextProps,
  type TextStyle,
} from "react-native";
import { FONT_FAMILIES, TYPE_SCALE } from "../theme/retro";

const DEFAULT_SIZE = 14;
/** Null outside any Text; inside one, whether the enclosing text is italic. */
const NestedText = createContext<{ italic: boolean } | null>(null);

const bodyFamily = (bold: boolean, italic: boolean) =>
  italic
    ? bold
      ? FONT_FAMILIES.bodyBoldItalic
      : FONT_FAMILIES.bodyItalic
    : bold
      ? FONT_FAMILIES.bodyBold
      : FONT_FAMILIES.body;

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
  opts: { heading?: boolean; bold?: boolean; italic?: boolean } = {},
): Pick<TextStyle, "fontFamily" | "fontWeight" | "fontStyle" | "fontSize"> {
  return {
    fontFamily: opts.heading
      ? FONT_FAMILIES.heading
      : bodyFamily(!!opts.bold, !!opts.italic),
    fontWeight: "normal",
    fontStyle: "normal",
    fontSize: scaleType(units),
  };
}

/**
 * App-wide text primitive. Body text uses Sky Log (bold from fontWeight >= 550, italic from
 * fontStyle "italic", inherited by nested Text); a style with `headingFont` uses Sky Anvil,
 * which has no italic. Sizes are type units, converted here.
 */
export function Text({ style, ...props }: TextProps) {
  const parent = useContext(NestedText);
  const nested = parent !== null;
  const flat = StyleSheet.flatten(style) ?? {};
  const heading = flat.fontFamily === FONT_FAMILIES.heading;
  const italic = flat.fontStyle ? flat.fontStyle === "italic" : (parent?.italic ?? false);
  const fontFamily = heading
    ? FONT_FAMILIES.heading
    : bodyFamily(isBold(flat.fontWeight), italic);

  const units = flat.fontSize ?? (nested ? undefined : DEFAULT_SIZE);
  const fontSize = units === undefined ? undefined : scaleType(units);
  const size: TextStyle = fontSize === undefined ? {} : { fontSize };
  if (flat.lineHeight !== undefined && fontSize !== undefined) {
    // Keep the original spacing, but never set lines tighter than the face itself.
    size.lineHeight = Math.max(flat.lineHeight * 1.1, fontSize * (heading ? 1 : 0.92));
  }
  if (flat.letterSpacing !== undefined) size.letterSpacing = flat.letterSpacing * (heading ? 0.5 : 1);

  return (
    <NestedText.Provider value={{ italic }}>
      {/* The slant is drawn into the face, so the platform must not slant it again. */}
      <NativeText
        {...props}
        style={[style, { fontFamily, fontWeight: "normal", fontStyle: "normal" }, size]}
      />
    </NestedText.Provider>
  );
}
