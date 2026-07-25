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
}

export function CircularMarkerSnapshot({
  photoUri,
  onReady,
}: CircularMarkerSnapshotProps) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const ref = useRef<View>(null);

  const capture = useCallback(() => {
    const target = ref.current;
    if (!target) return;

    requestAnimationFrame(() => {
      void captureRef(target, {
        format: "png",
        quality: 1,
        result: "tmpfile",
      })
        .then((uri) => onReady(photoUri, uri))
        .catch(() => {
          // Keep the live marker-view fallback if a thumbnail cannot be captured.
        });
    });
  }, [onReady, photoUri]);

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
 * A map marker that shows a tiny circular thumbnail of the observation's photo
 * (falling back to a colored dot when there's no photo).
 *
 * Photo markers use a pre-rendered circular PNG via the Marker `image` prop.
 * That avoids the Expo SDK 54 / Fabric bug where custom Marker children ignore
 * rounded clipping on Android. While the PNG is being prepared, we fall back to
 * the old custom view so the marker still appears.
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
      tracksViewChanges
      anchor={{ x: 0.5, y: 0.5 }}
    >
      {photoUri ? (
        <View style={styles.ring}>
          <Image source={{ uri: photoUri }} style={styles.thumb} />
        </View>
      ) : (
        <View style={styles.dot} />
      )}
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
