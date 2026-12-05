import { Image, Pressable, View } from "react-native";
import { formatObservation, observationRarity } from "../../taxonomy";
import { headingFont } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { formatRelativeTime } from "../../utils/time";
import { DitherFill, PixelButton, Tag } from "../pixel";
import { PixelIcon, type PixelIconName } from "../PixelIcon";
import { Text } from "../RetroText";
import type { LocatedSighting } from "./clusters";
import { usePlaceName } from "./usePlaceName";

export const SIGHTING_CARD_HEIGHT = 300;

/** Rarity weights at/above "rare" earn a Rare tag on the card. */
const RARE_WEIGHT_MIN = 3;

interface Props {
  /** The sightings in the tapped marker/cluster, most recent first. */
  sightings: LocatedSighting[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onOpen: (sightingId: string) => void;
  /** Sighting ids that first added a taxon to the dex. */
  firstCatchIds: Set<string>;
}

/** Bottom card for a tapped marker: photo, name, time, tags, step-through. */
export function SightingCard({
  sightings,
  index,
  onIndexChange,
  onClose,
  onOpen,
  firstCatchIds,
}: Props) {
  const { colors } = useAppTheme();
  const s = sightings[Math.min(index, sightings.length - 1)];
  const place = usePlaceName(s ? { latitude: s.latitude, longitude: s.longitude } : null);
  if (!s) return null;

  const total = sightings.length;
  const name = formatObservation(s.observation);
  const when = formatRelativeTime(s.observedAt ?? s.createdAt);
  const confidence = `${Math.round(s.confidence * 100)}% confidence`;
  const rarity = observationRarity(s.observation);
  const isRare = (rarity?.weight ?? 0) >= RARE_WEIGHT_MIN;
  const step = (d: number) => onIndexChange((index + d + total) % total);

  return (
    <View
      accessibilityLabel="Selected sighting"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: SIGHTING_CARD_HEIGHT,
        paddingTop: 8,
        paddingHorizontal: 16,
        gap: 12,
        backgroundColor: colors.background,
        borderTopWidth: 3,
        borderTopColor: colors.ink,
      }}
    >
      <View style={{ alignSelf: "center", width: 40, height: 4, backgroundColor: colors.panelLight }} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          numberOfLines={1}
          style={{ flex: 1, ...headingFont, fontSize: 11, letterSpacing: 1, color: colors.muted }}
        >
          {`${(place ?? "").toUpperCase()} · ${index + 1} OF ${total}`}
        </Text>
        {total > 1 ? (
          <>
            <StepButton icon="chevron-left" label="Previous sighting here" onPress={() => step(-1)} />
            <StepButton icon="chevron-right" label="Next sighting here" onPress={() => step(1)} />
          </>
        ) : null}
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={4}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <PixelIcon name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>

      <View style={{ flexDirection: "row", gap: 12 }}>
        <View
          style={{
            width: 104,
            height: 104,
            borderWidth: 3,
            borderColor: colors.ink,
            overflow: "hidden",
            backgroundColor: colors.panel,
            shadowColor: colors.ink,
            shadowOffset: { width: 3, height: 3 },
            shadowOpacity: 1,
            shadowRadius: 0,
            elevation: 4,
          }}
        >
          {s.photoUri ? (
            <Image
              source={{ uri: s.photoUri }}
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
          ) : (
            <DitherFill />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Text
            accessibilityRole="header"
            numberOfLines={3}
            style={{ ...headingFont, fontSize: 14, lineHeight: 18, letterSpacing: 1, color: colors.paper }}
          >
            {name.toUpperCase()}
          </Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {when} · {confidence}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {firstCatchIds.has(s.id) ? <Tag label="New to Dex" tone="new" /> : null}
            {isRare && rarity ? <Tag label={rarity.label} tone="rare" /> : null}
          </View>
        </View>
      </View>

      <PixelButton label="Open observation" icon="eye" onPress={() => onOpen(s.id)} />
    </View>
  );
}

function StepButton({
  icon,
  label,
  onPress,
}: {
  icon: PixelIconName;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.panel,
        borderWidth: 3,
        borderColor: colors.ink,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <PixelIcon name={icon} size={18} color={colors.paper} />
    </Pressable>
  );
}
