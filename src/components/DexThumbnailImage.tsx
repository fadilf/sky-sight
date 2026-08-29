import { Image } from "expo-image";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useEffect, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Buffer } from "buffer";
import * as jpeg from "jpeg-js";

if (!("Buffer" in globalThis)) {
  (globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;
}

const cacheDirectory = new Directory(Paths.cache, "dex-posterized");
const POSTERIZE_STRENGTH = 0.5;
const posterizeQueue: Array<() => Promise<void>> = [];
let processingQueue = false;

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

async function runPosterizeQueue(): Promise<void> {
  while (posterizeQueue.length > 0) {
    await posterizeQueue.shift()?.();
  }
  processingQueue = false;
}

function enqueuePosterization<T>(work: () => Promise<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  posterizeQueue.push(async () => {
    try {
      resolve(await work());
    } catch (error) {
      reject(error);
    }
  });
  if (!processingQueue) {
    processingQueue = true;
    void runPosterizeQueue();
  }
  return promise;
}

async function makePosterizedThumbnail(uri: string): Promise<string> {
  if (!cacheDirectory.exists) {
    cacheDirectory.create({ idempotent: true, intermediates: true });
  }
  const destination = cachedThumbnailFor(uri);
  if (destination.exists) return destination.uri;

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

/**
 * Non-destructive limited-palette render for the Dex gallery.
 *
 * Only mounted FlatList cells enqueue work, and one thumbnail is processed at a
 * time. The filter remains intact without collection-sized JavaScript bursts.
 */
export function DexThumbnailImage({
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
    } else {
      setDisplayUri(null);
      void enqueuePosterization(() => makePosterizedThumbnail(uri))
        .then((posterizedUri) => {
          if (active) setDisplayUri(posterizedUri);
        })
        .catch(() => {
          if (active) setDisplayUri(uri);
        });
    }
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
