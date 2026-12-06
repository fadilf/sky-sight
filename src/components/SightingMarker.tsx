import { useCallback, useRef } from "react";
import { Image, View } from "react-native";
import { Marker } from "react-native-maps";
import { captureRef } from "react-native-view-shot";
import { headingFont } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import { useBriefTracking } from "./map/useBriefTracking";
import { Text } from "./RetroText";

/**
 * Marker images are pre-rendered PNGs (see MarkerSnapshot). Every snapshot uses
 * the same canvas so a single anchor works for all of them: a 44pt square photo
 * tile in the bottom-left, with headroom top-right for the cluster count badge.
 */
const TILE = 44;
const BADGE = 22;
const PAD = 12; // badge overhang beyond the tile's top/right edge
const CANVAS = TILE + PAD;
const PHOTO_ANCHOR = { x: TILE / 2 / CANVAS, y: (PAD + TILE / 2) / CANVAS };

/** Badge text for a cluster of `count` sightings ("" for a lone sighting). */
const badgeText = (count: number) => (count <= 1 ? "" : count > 99 ? "99+" : String(count));

/** Cache key for a marker image: one per (photo, badge) combination. */
export const markerImageKey = (photoUri: string, count = 1): string =>
  `${photoUri}#${badgeText(count)}`;

interface MarkerSnapshotProps {
  photoUri: string;
  /** Cluster size; > 1 draws a yellow count badge. */
  count?: number;
  /** Key reported back to the callbacks (defaults to markerImageKey). */
  imageKey?: string;
  onReady: (imageKey: string, markerImageUri: string) => void;
  onError: (imageKey: string) => void;
}

/**
 * Renders a square, ink-bordered photo tile (plus optional count badge)
 * off-screen and captures it to a temp PNG for use as a static marker image.
 */
export function MarkerSnapshot({
  photoUri,
  count = 1,
  imageKey,
  onReady,
  onError,
}: MarkerSnapshotProps) {
  const { colors } = useAppTheme();
  const ref = useRef<View>(null);
  const captureStarted = useRef(false);
  const key = imageKey ?? markerImageKey(photoUri, count);
  const badge = badgeText(count);

  const capture = useCallback(() => {
    const target = ref.current;
    if (!target || captureStarted.current) return;
    captureStarted.current = true;

    requestAnimationFrame(() => {
      void captureRef(target, {
        format: "png",
        quality: 1,
        result: "tmpfile",
      })
        .then((uri) => onReady(key, uri))
        .catch(() => onError(key));
    });
  }, [key, onError, onReady]);

  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: -1000, top: -1000, width: CANVAS, height: CANVAS }}
    >
      <View
        ref={ref}
        collapsable={false}
        style={{ width: CANVAS, height: CANVAS, backgroundColor: "transparent" }}
      >
        <View
          style={{
            position: "absolute",
            left: 0,
            top: PAD,
            width: TILE,
            height: TILE,
            borderWidth: 3,
            borderColor: colors.ink,
            backgroundColor: colors.panel,
            overflow: "hidden",
          }}
        >
          <Image
            source={{ uri: photoUri }}
            style={{ width: TILE - 6, height: TILE - 6 }}
            resizeMode="cover"
            onLoad={capture}
            onError={() => onError(key)}
          />
        </View>
        {badge ? (
          <View
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              minWidth: BADGE,
              height: BADGE,
              paddingHorizontal: 3,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.yellow,
              borderWidth: 2,
              borderColor: colors.ink,
            }}
          >
            <Text style={{ ...headingFont, fontSize: 10, color: colors.ink }}>{badge}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Legacy API (photo-keyed, no badge). Kept for existing importers. */
export function CircularMarkerSnapshot({
  photoUri,
  onReady,
  onError,
}: {
  photoUri: string;
  onReady: (photoUri: string, markerImageUri: string) => void;
  onError: (photoUri: string) => void;
}) {
  return (
    <MarkerSnapshot
      photoUri={photoUri}
      imageKey={photoUri}
      onReady={(_, uri) => onReady(photoUri, uri)}
      onError={() => onError(photoUri)}
    />
  );
}

interface Props {
  coordinate: { latitude: number; longitude: number };
  /** Cover photo for the sighting/cluster, or null -> plain tile fallback. */
  photoUri: string | null;
  /** Pre-rendered PNG from MarkerSnapshot (matching `count`). */
  markerImageUri?: string;
  /** Number of sightings this marker stands for. */
  count?: number;
  /** "dot" = small square used while another layer (radar) is in focus. */
  variant?: "photo" | "dot";
  /** Native callout text. Omit when the screen shows its own card on press. */
  title?: string;
  description?: string;
  accessibilityLabel?: string;
  opacity?: number;
  zIndex?: number;
  onPress?: () => void;
}

/**
 * A map marker for a sighting or a cluster of sightings: a square photo tile
 * with an ink border (and yellow count badge for clusters), pre-rendered to an
 * image. Until that image is ready — or when there is no photo — it falls back
 * to a small live view.
 *
 * Keeping `tracksViewChanges` off is important: a collection-sized set of live
 * React marker views forces Google Maps to snapshot every marker repeatedly.
 */
export function SightingMarker({
  coordinate,
  photoUri,
  markerImageUri,
  count = 1,
  variant = "photo",
  title,
  description,
  accessibilityLabel,
  opacity,
  zIndex,
  onPress,
}: Props) {
  const { colors } = useAppTheme();
  const badge = badgeText(count);
  const needsLiveView = variant === "photo" && !(photoUri && markerImageUri) && !!badge;
  const tracking = useBriefTracking(`${variant}:${badge}:${colors.ink}`);

  if (variant === "photo" && photoUri && markerImageUri) {
    return (
      <Marker
        coordinate={coordinate}
        title={title}
        description={description}
        accessibilityLabel={accessibilityLabel}
        image={{ uri: markerImageUri }}
        tracksViewChanges={false}
        anchor={PHOTO_ANCHOR}
        opacity={opacity}
        zIndex={zIndex}
        onPress={onPress}
      />
    );
  }

  if (variant === "dot") {
    return (
      <Marker
        coordinate={coordinate}
        accessibilityLabel={accessibilityLabel}
        tracksViewChanges={tracking}
        anchor={{ x: 0.5, y: 0.5 }}
        opacity={opacity}
        zIndex={zIndex}
        onPress={onPress}
      >
        <View
          style={{
            width: 12,
            height: 12,
            backgroundColor: colors.yellow,
            borderWidth: 2,
            borderColor: colors.ink,
          }}
        />
      </Marker>
    );
  }

  // No snapshot (no photo, still rendering, or it failed): a small square, with
  // the count inside when this stands for several sightings.
  return (
    <Marker
      coordinate={coordinate}
      title={title}
      description={description}
      accessibilityLabel={accessibilityLabel}
      tracksViewChanges={needsLiveView ? tracking : false}
      anchor={{ x: 0.5, y: 0.5 }}
      opacity={opacity}
      zIndex={zIndex}
      onPress={onPress}
    >
      {badge ? (
        <View
          style={{
            minWidth: 28,
            height: 28,
            paddingHorizontal: 4,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.yellow,
            borderWidth: 3,
            borderColor: colors.ink,
          }}
        >
          <Text style={{ ...headingFont, fontSize: 11, color: colors.ink }}>{badge}</Text>
        </View>
      ) : (
        <View
          style={{
            width: 18,
            height: 18,
            backgroundColor: colors.red,
            borderWidth: 3,
            borderColor: colors.paper,
          }}
        />
      )}
    </Marker>
  );
}
