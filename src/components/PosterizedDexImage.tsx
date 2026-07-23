import { Image } from "expo-image";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useEffect, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Buffer } from "buffer";
import * as jpeg from "jpeg-js";

// jpeg-js uses Buffer internally. Expo Go does not set it globally by default.
if (!("Buffer" in globalThis)) {
  (globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;
}

const cacheDirectory = new Directory(Paths.cache, "dex-posterized");
const POSTERIZE_STRENGTH = 0.5;

const cacheNameFor = (uri: string) => {
  let hash = 5381;
  for (let i = 0; i < uri.length; i += 1) {
    hash = (hash * 33) ^ uri.charCodeAt(i);
  }
  return `posterized-v2-${(hash >>> 0).toString(36)}.jpg`;
};

const cachedThumbnailFor = (uri: string) =>
  new File(cacheDirectory, cacheNameFor(uri));

const clamp = (value: number) => Math.max(0, Math.min(255, value));

const posterize = (value: number, levels: number) => {
  const contrasted = clamp((value - 128) * 1.1 + 128);
  const quantized =
    Math.round((contrasted / 255) * (levels - 1)) * (255 / (levels - 1));
  return value + (quantized - value) * POSTERIZE_STRENGTH;
};

async function makePosterizedThumbnail(uri: string) {
  if (!cacheDirectory.exists) {
    cacheDirectory.create({ idempotent: true, intermediates: true });
  }
  const destination = cachedThumbnailFor(uri);
  if (destination.exists) return destination.uri;

  // Native downsampling keeps the JavaScript color pass small and fast.
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: 300 });
  const rendered = await context.renderAsync();
  const resized = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.88,
  });
  const decoded = jpeg.decode(await new File(resized.uri).bytes(), {
    useTArray: true,
  });

  for (let index = 0; index < decoded.data.length; index += 4) {
    decoded.data[index] = posterize(decoded.data[index], 6);
    decoded.data[index + 1] = posterize(decoded.data[index + 1], 7);
    decoded.data[index + 2] = posterize(decoded.data[index + 2], 6);
  }

  const encoded = jpeg.encode(decoded, 86);
  destination.write(new Uint8Array(encoded.data));
  return destination.uri;
}

/** A non-destructive, cached limited-palette render used only in the Dex gallery. */
export function PosterizedDexImage({
  uri,
  style,
}: {
  uri: string;
  style: StyleProp<ViewStyle>;
}) {
  const [displayUri, setDisplayUri] = useState<string | null>(() => {
    const cached = cachedThumbnailFor(uri);
    return cached.exists ? cached.uri : null;
  });

  useEffect(() => {
    let active = true;
    const cached = cachedThumbnailFor(uri);
    if (cached.exists) {
      setDisplayUri(cached.uri);
      return () => {
        active = false;
      };
    }

    // Avoid flashing the unfiltered source while the first thumbnail is made.
    setDisplayUri(null);
    makePosterizedThumbnail(uri)
      .then((posterizedUri) => {
        if (active) setDisplayUri(posterizedUri);
      })
      .catch(() => {
        // If an unusual source cannot be decoded, fall back to the original.
        if (active) setDisplayUri(uri);
      });
    return () => {
      active = false;
    };
  }, [uri]);

  return (
    <View style={style}>
      {displayUri ? (
        <Image
          source={{ uri: displayUri }}
          style={styles.image}
          contentFit="cover"
          recyclingKey={uri}
          cachePolicy="memory-disk"
          transition={80}
        />
      ) : (
        <View style={styles.placeholder} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  image: StyleSheet.absoluteFill,
  placeholder: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#334878",
  },
});
