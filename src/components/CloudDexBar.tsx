/**
 * The split CloudDex bar: one cell per taxon (56), grouped by kind with a gap
 * between groups and each group in its own colour. `focusKind` dims the other
 * groups (the Genera tab focuses genera). Tapping opens the overview.
 */
import { Pressable, View } from "react-native";
import { kindColor, type DexProgress } from "../progress/progress";
import { headingFont } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import type { TaxonKind } from "../taxonomy/types";
import { PixelIcon } from "./PixelIcon";
import { Text } from "./RetroText";

export function SplitBar({
  progress,
  focusKind,
  height = 12,
  emptyColor,
}: {
  progress: DexProgress;
  focusKind?: TaxonKind;
  height?: number;
  emptyColor?: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={{ flex: 1, flexDirection: "row", gap: 4, height }}>
      {progress.groups.map((g) => {
        const color = kindColor(colors, g.kind);
        return (
          <View
            key={g.kind}
            style={{
              flex: g.total,
              flexDirection: "row",
              gap: 1,
              opacity: focusKind && focusKind !== g.kind ? 0.3 : 1,
            }}
          >
            {g.items.map((item) => (
              <View
                key={item.id}
                style={{ flex: 1, backgroundColor: item.got ? color : emptyColor ?? colors.panel }}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

export function CloudDexBar({
  progress,
  focusKind,
  onPress,
}: {
  progress: DexProgress;
  focusKind?: TaxonKind;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const focus = focusKind ? progress.groups.find((g) => g.kind === focusKind) : undefined;
  const label = focus
    ? `${focus.label} ${focus.got} of ${focus.total}, CloudDex ${progress.got} of ${progress.total}`
    : `CloudDex ${progress.got} of ${progress.total}`;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens your CloudDex progress overview"
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingRight: 4,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <SplitBar progress={progress} focusKind={focusKind} />
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 12, color: colors.yellow }}>
          {focus ? focus.got : progress.got}
          <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 12, color: colors.muted }}>
            /{focus ? focus.total : progress.total}
          </Text>
        </Text>
        {focus ? (
          <Text style={{ fontSize: 10, color: colors.muted }}>
            dex {progress.got}/{progress.total}
          </Text>
        ) : null}
      </View>
      <PixelIcon name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
  );
}
