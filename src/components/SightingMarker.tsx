import { useCallback, useRef } from "react";
import { Image, StyleSheet, View } from "react-native";
import { RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { Marker } from "react-native-maps";
import { captureRef } from "react-native-view-shot";

interface Props {
  coordinate: { latitude: number; longitude: number };
  /** Cover photo for the sighting, or null -> colored-dot fallback. */
  photoUri: string | null;
  /** Circular marker PNG rendered by CircularMarkerSnapshot. */
  markerImageUri?: string;
  title: string;
  description: string;
}

interface CircularMarkerSnapshotProps {
  photoUri: string;
  onReady: (photoUri: string, markerImageUri: string) => void;
  onError: (photoUri: string) => void;
}

export function CircularMarkerSnapshot({
  photoUri,
  onReady,
  onError,
}: CircularMarkerSnapshotProps) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const ref = useRef<View>(null);
  const captureStarted = useRef(false);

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
        .then((uri) => onReady(photoUri, uri))
        .catch(() => onError(photoUri));
    });
  }, [onError, onReady, photoUri]);

  return (
    <View pointerEvents="none" style={styles.snapshotStage}>
      <View ref={ref} collapsable={false} style={styles.ring}>
        <Image
          source={{ uri: photoUri }}
          style={styles.thumb}
          resizeMode="cover"
          onLoad={capture}
        />
      </View>
    </View>
  );
}

/**
 * A map marker that shows a tiny pre-rendered thumbnail of the observation's
 * photo. Until that image is ready, it uses a non-tracking dot.
 *
 * Keeping `tracksViewChanges` off is important: a collection-sized set of live
 * React marker views forces Google Maps to snapshot every marker repeatedly.
 */
export function SightingMarker({
  coordinate,
  photoUri,
  markerImageUri,
  title,
  description,
}: Props) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  if (photoUri && markerImageUri) {
    return (
      <Marker
        coordinate={coordinate}
        title={title}
        description={description}
        image={{ uri: markerImageUri }}
        tracksViewChanges={false}
        anchor={{ x: 0.5, y: 0.5 }}
      />
    );
  }

  return (
    <Marker
      coordinate={coordinate}
      title={title}
      description={description}
      tracksViewChanges={false}
      anchor={{ x: 0.5, y: 0.5 }}
    >
      <View style={styles.dot} />
    </Marker>
  );
}

const createStyles = () => StyleSheet.create({
  snapshotStage: {
    position: "absolute",
    left: -1000,
    top: -1000,
    width: 44,
    height: 44,
  },
  ring: {
    width: 44,
    height: 44,
    borderRadius: 2,
    borderWidth: 3,
    borderColor: RETRO.ink,
    backgroundColor: RETRO.yellow,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  thumb: {
    width: 36,
    height: 36,
    borderRadius: 0,
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: 1,
    backgroundColor: RETRO.red,
    borderWidth: 3,
    borderColor: RETRO.paper,
  },
});

let styles = createStyles();
