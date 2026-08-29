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
    "352282950d6c3c98cd479024581e827b74218c13d25db5705f2bc25dddbc8c97",
  "assets/brand/sky-sight-mark.svg":
    "352282950d6c3c98cd479024581e827b74218c13d25db5705f2bc25dddbc8c97",
  "assets/brand/sky-sight-mark.png":
    "eb7d2399c686c1d5f695d763495a306b12a9574c6cba7a9f9bb22db6f348eca6",
  "assets/brand/sky-sight-mark-adaptive-foreground.png":
    "1b88e07ce4240b5926c49f6e8011dfcd6a241aa9667efa955e44bd7c9b639367",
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
  "assets/brand/sky-sight-mark.svg",
  "assets/brand/sky-sight-mark.png",
  "assets/brand/sky-sight-mark-adaptive-foreground.png",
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
    asset.endsWith(".svg")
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
const fullIconSource = readFileSync(
  resolve(root, "assets/brand/sky-sight-mark.png")
);
for (const asset of ["assets/icon.png", "assets/favicon.png", "assets/splash-icon.png"]) {
  if (!readFileSync(resolve(root, asset)).equals(fullIconSource)) {
    throw new Error(
      `Brand check failed: ${asset} must match the Taildropped full icon source.`
    );
  }
}
if (!readFileSync(resolve(root, "assets/splash-icon.png")).equals(fullIcon)) {
  throw new Error(
    "Brand check failed: assets/splash-icon.png must match the canonical full icon."
  );
}

const adaptivePng = readFileSync(resolve(root, "assets/adaptive-icon.png"));
const adaptiveSource = readFileSync(
  resolve(root, "assets/brand/sky-sight-mark-adaptive-foreground.png")
);
if (!adaptivePng.equals(adaptiveSource)) {
  throw new Error(
    "Brand check failed: adaptive foreground must match the Taildropped adaptive source."
  );
}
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
