import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(resolve(root, "app.json"), "utf8"));
const expected = {
  icon: "./assets/icon.png",
  adaptiveForeground: "./assets/adaptive-icon.png",
  favicon: "./assets/favicon.png",
};
const canonicalHashes = {
  "assets/sky-sight-mark.svg":
    "826b5ae16d3c6b8fa5ea7a0192f0b022b2e1957ac3867c67914b6b5ed6dffea2",
  "assets/icon.png":
    "2fda064e4811bf5c679142af81ecb1896424492f4cccd66393e70a59c93d96f0",
  "assets/adaptive-icon.png":
    "0d3890284755839cbb5d683b1ab128f9687c62101b4f4fd76346ae5dae4c088e",
  "assets/favicon.png":
    "abcd0a645cc6ff774eeff8249bdc6c1a324294c58b77459f1a88e3ef9b5fb8ce",
};

if (config.expo.icon !== expected.icon) {
  throw new Error(`Brand check failed: app icon must be ${expected.icon}.`);
}
if (
  config.expo.android?.adaptiveIcon?.foregroundImage !==
  expected.adaptiveForeground
) {
  throw new Error(
    `Brand check failed: adaptive foreground must be ${expected.adaptiveForeground}.`
  );
}
if (config.expo.web?.favicon !== expected.favicon) {
  throw new Error(`Brand check failed: favicon must be ${expected.favicon}.`);
}

const splashPlugin = config.expo.plugins.find(
  (entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen"
);
if (!splashPlugin || splashPlugin[1]?.image !== expected.icon) {
  throw new Error("Brand check failed: splash screen must use ./assets/icon.png.");
}

for (const asset of [
  "assets/sky-sight-mark.svg",
  "assets/icon.png",
  "assets/adaptive-icon.png",
  "assets/favicon.png",
  "assets/splash-icon.png",
]) {
  if (!existsSync(resolve(root, asset))) {
    throw new Error(`Brand check failed: missing ${asset}.`);
  }
}

for (const [asset, expectedHash] of Object.entries(canonicalHashes)) {
  const assetBytes =
    asset === "assets/sky-sight-mark.svg"
      ? Buffer.from(
          readFileSync(resolve(root, asset), "utf8").replace(/\r\n/g, "\n")
        )
      : readFileSync(resolve(root, asset));
  const actualHash = createHash("sha256")
    .update(assetBytes)
    .digest("hex");
  if (actualHash !== expectedHash) {
    throw new Error(
      `Brand check failed: ${asset} does not match the approved Sky Sight identity.`
    );
  }
}
if (existsSync(resolve(root, "icon.png"))) {
  throw new Error(
    "Brand check failed: remove root icon.png; it is an ambiguous icon source."
  );
}

const fullIcon = readFileSync(resolve(root, "assets/icon.png"));
const splashFallback = readFileSync(resolve(root, "assets/splash-icon.png"));
if (!splashFallback.equals(fullIcon)) {
  throw new Error(
    "Brand check failed: assets/splash-icon.png must match the canonical full icon."
  );
}

const adaptivePng = readFileSync(resolve(root, "assets/adaptive-icon.png"));
const pngSignature = "89504e470d0a1a0a";
if (adaptivePng.subarray(0, 8).toString("hex") !== pngSignature) {
  throw new Error("Brand check failed: adaptive foreground is not a PNG.");
}

let offset = 8;
let idat = Buffer.alloc(0);
let colorType;
while (offset < adaptivePng.length) {
  const length = adaptivePng.readUInt32BE(offset);
  const type = adaptivePng.subarray(offset + 4, offset + 8).toString("ascii");
  const data = adaptivePng.subarray(offset + 8, offset + 8 + length);
  if (type === "IHDR") colorType = data[9];
  if (type === "IDAT") idat = Buffer.concat([idat, data]);
  offset += 12 + length;
}
if (colorType !== 6 || inflateSync(idat)[4] !== 0) {
  throw new Error(
    "Brand check failed: adaptive foreground must have transparent padding."
  );
}

console.log("Brand check passed: full, adaptive, splash, and favicon roles are valid.");
