import type { TextStyle, ViewStyle } from "react-native";

export type RetroPalette = {
  ink: string;
  background: string;
  panel: string;
  panelLight: string;
  paper: string;
  muted: string;
  yellow: string;
  red: string;
  green: string;
  sky: string;
  white: string;
};

export const COLOR_SCHEMES = {
  alpine: {
    name: "Alpine blue",
    colors: {
      ink: "#10283b", background: "#17475b", panel: "#28677a", panelLight: "#3d8294",
      paper: "#efffe9", muted: "#aed4d0", yellow: "#f5cf5c", red: "#ef7770",
      green: "#8be0ad", sky: "#81d4ed", white: "#fbfff7",
    },
  },
  midnight: {
    name: "Midnight sky",
    colors: {
      ink: "#10182f", background: "#182442", panel: "#26365f", panelLight: "#334878",
      paper: "#fff4d2", muted: "#a7b5d6", yellow: "#f6c445", red: "#ef5b5b",
      green: "#68d391", sky: "#72c7e8", white: "#fffaf0",
    },
  },
  dawn: {
    name: "Dawn patrol",
    colors: {
      ink: "#36223d", background: "#5a3558", panel: "#7a4c6e", panelLight: "#956282",
      paper: "#fff2d8", muted: "#dfb9c2", yellow: "#ffc65c", red: "#f17578",
      green: "#8bd3a6", sky: "#8ecae6", white: "#fff9ed",
    },
  },
  evergreen: {
    name: "Evergreen",
    colors: {
      ink: "#15291e", background: "#254634", panel: "#38624a", panelLight: "#4c7a5c",
      paper: "#fff8dc", muted: "#c0d0ad", yellow: "#e9c65a", red: "#e66d69",
      green: "#8fd18c", sky: "#80c8c7", white: "#fffdf2",
    },
  },
} as const satisfies Record<string, { name: string; colors: RetroPalette }>;

export type ColorSchemeId = keyof typeof COLOR_SCHEMES;

/**
 * Shared palette used by the existing pixel components. It is updated when a
 * scheme is selected so token-based colors stay in step across the app.
 */
export const RETRO: RetroPalette = { ...COLOR_SCHEMES.alpine.colors };

export function applyColorScheme(scheme: ColorSchemeId) {
  Object.assign(RETRO, COLOR_SCHEMES[scheme].colors);
}

/** Linear blend of two #rrggbb colors; t=0 → a, t=1 → b. */
export function mix(a: string, b: string, t: number): string {
  const p = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [ar, ag, ab] = p(a);
  const [br, bg, bb] = p(b);
  const c = (x: number, y: number) =>
    Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`;
}

/** #rrggbb + alpha (0–1) → rgba() string. */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Typefaces. Sky Log (body, regular and bold) and Sky Anvil (headings, capitals only) are
 * bitmap faces drawn for the app; their sources and build script live in scripts/fonts.
 */
export const FONT_FAMILIES = {
  body: "SkyLog_400Regular",
  bodyBold: "SkyLog_700Bold",
  bodyItalic: "SkyLog_400Italic",
  bodyBoldItalic: "SkyLog_700BoldItalic",
  heading: "SkyAnvil_400Regular",
} as const;

/**
 * fontSize in styles is written in type units: the app's original scale, where 10 units is
 * one 16 px em of the Sky faces. `Text` multiplies by this when it renders, so 10, 15 and 20
 * land on crisp 16, 24 and 32 px sizes. A written lineHeight is kept close to its value.
 */
export const TYPE_SCALE = 1.6;

export const pixelFont: TextStyle = {
  fontFamily: FONT_FAMILIES.body,
};

export const headingFont: TextStyle = {
  fontFamily: FONT_FAMILIES.heading,
};

export const pixelButton: ViewStyle = {
  borderWidth: 3,
  borderColor: RETRO.ink,
  borderRadius: 2,
  shadowColor: RETRO.ink,
  shadowOffset: { width: 3, height: 3 },
  shadowOpacity: 1,
  shadowRadius: 0,
  elevation: 4,
};
