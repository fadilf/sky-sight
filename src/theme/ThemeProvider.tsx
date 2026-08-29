import Storage from "expo-sqlite/kv-store";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { applyColorScheme, COLOR_SCHEMES, type ColorSchemeId, type RetroPalette } from "./retro";

const STORAGE_KEY = "sky-sight.color-scheme";

type ThemeContextValue = {
  colorScheme: ColorSchemeId;
  colors: RetroPalette;
  setColorScheme: (scheme: ColorSchemeId) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [colorScheme, setColorSchemeState] = useState<ColorSchemeId>("alpine");

  useEffect(() => {
    Storage.getItem(STORAGE_KEY).then((saved) => {
      if (saved && saved in COLOR_SCHEMES) {
        const scheme = saved as ColorSchemeId;
        applyColorScheme(scheme);
        setColorSchemeState(scheme);
      }
    }).catch(() => undefined);
  }, []);

  const setColorScheme = (scheme: ColorSchemeId) => {
    applyColorScheme(scheme);
    setColorSchemeState(scheme);
    Storage.setItem(STORAGE_KEY, scheme).catch(() => undefined);
  };

  const value = useMemo(() => ({
    colorScheme,
    colors: COLOR_SCHEMES[colorScheme].colors,
    setColorScheme,
  }), [colorScheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useAppTheme must be used within ThemeProvider");
  return theme;
}

/** Recreates module-level StyleSheets when the active palette changes. */
export function usePaletteStyleRefresh(refresh: () => void) {
  useAppTheme();
  refresh();
}
