import { type ReactNode, useState } from "react";
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  UIManager,
  View,
} from "react-native";
import { headingFont, pixelPanel, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { Text } from "./RetroText";
import { PixelIcon } from "./PixelIcon";

// LayoutAnimation needs to be opted into on the old Android architecture.
if (
  Platform.OS === "android" &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

/**
 * A collapsible section. Tapping the header animates the body open/closed.
 * Stack several of these to build a list of drawers.
 */
export function Drawer({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const [open, setOpen] = useState(defaultOpen);

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen((o) => !o);
  };

  return (
    <View style={styles.drawer}>
      <Pressable
        style={styles.header}
        onPress={toggle}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text style={styles.title}>{title}</Text>
        <PixelIcon
          name={open ? "chevron-up" : "chevron-down"}
          size={18}
          color={RETRO.yellow}
        />
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  drawer: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    marginBottom: 14,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 13,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  body: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
});

let styles = createStyles();
