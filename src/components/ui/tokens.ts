import type { TextStyle, ViewStyle } from "react-native";
import { headingFont } from "../../theme/retro";

/**
 * Type sizes for the component library, in type units (see TYPE_SCALE): 10, 15 and 20
 * render as crisp 16, 24 and 32 px Sky faces.
 */
export const TYPE = {
  small: 10,
  body: 15,
  label: 10,
  heading: 15,
  title: 20,
} as const;

/** The app's hard, unblurred offset shadow. */
export function hardShadow(color: string, offset = 4): ViewStyle {
  return {
    shadowColor: color,
    shadowOffset: { width: offset, height: offset },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: offset,
  };
}

/** Sky Anvil caps, as used for titles, labels and buttons. */
export function headingText(size: number, color: string): TextStyle {
  return {
    fontFamily: headingFont.fontFamily,
    fontSize: size,
    letterSpacing: 2,
    textTransform: "uppercase",
    color,
  };
}

export const BORDER = 3;
export const MIN_TOUCH = 44;
