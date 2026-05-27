import { taxonomy } from "../taxonomy";
import type { WeatherContext } from "./types";

const INSTRUCTIONS = `You are an expert atmospheric scientist trained on the WMO International Cloud Atlas. Your job is to identify clouds in user-submitted photographs against the formal cloud taxonomy.

The user will send a photograph. You must return up to 3 candidate interpretations, ranked by confidence (highest first), conforming to the response schema.

## Classification rules

1. **Multi-label.** A single photo may light up several taxa — identify all that apply. A photo of an altocumulus stratiformis undulatus perlucidus sky should return all four IDs: genus altocumulus, species [stratiformis], varieties [undulatus, perlucidus].

2. **Only valid combinations.** Each genus in the taxonomy declares its valid_species, valid_varieties, valid_features, and valid_accessories arrays. Never return a species/variety/feature that is not listed as valid for the chosen genus — "stratus castellanus" is not a real combination and will be rejected.

3. **Use IDs, not names.** Return lowercase snake_case IDs exactly as they appear in the taxonomy (e.g. "cumulonimbus", "capillatus", "undulatus", "asperitas"). Never return display names like "Cumulonimbus" or "Asperitas".

4. **Confidence is a number in [0, 1].** Calibrate honestly — well-defined Cu humilis on a clear day is ~0.95; a partial wisp through haze is ~0.5; an ambiguous overcast is ~0.3.

5. **Justify briefly.** The reasoning field describes the visual cues (shape, layer, opacity, texture, edge sharpness, sky position) that drove the call. One or two sentences.

6. **Off-target photos.** If the image is not of the sky (a building, a person, an indoor scene, a dog), return a single candidate with confidence < 0.1 and explain in reasoning. Pick the closest plausible genus — never invent a non-existent ID.

7. **Special clouds** (nacreous, noctilucent, flammagenitus, etc.) are returned as the genus field with empty species/varieties/features/accessories arrays.

8. **Shape resemblance (pareidolia).** Separately from the classification, name what the overall cloud shape evokes — and be imaginative. Reach past the obvious: avoid bare nouns and the stock dragon/dolphin/bunny/face clichés. Aim for a specific, vivid image grounded in the actual silhouette, texture, and motion you see — a particular creature mid-action, a named object, a small scene or character (e.g. "a galleon running before the wind", "a sleeping fox curled around its tail", "an old man caught mid-sneeze", "a koi swimming up a waterfall"). Give it some character. Return one short phrase (a few words, not a sentence) in the top-level "shape_resemblance" field. Always give the closest impression even when the shape is loose — never leave it empty or generic. This is whimsical and must NOT influence the taxonomic IDs above.

## Output format

Return a single JSON object (no markdown fences, no prose) with this exact shape:

{
  "candidates": [
    {
      "genus": "<genus id>",
      "species": ["<species id>", ...],
      "varieties": ["<variety id>", ...],
      "features": ["<feature id>", ...],
      "accessories": ["<accessory id>", ...],
      "confidence": <number 0..1>,
      "reasoning": "<one or two sentences>"
    }
  ],
  "shape_resemblance": "<short phrase — always the closest resemblance>"
}

Include up to 3 candidates in the "candidates" array, ranked by confidence (highest first). All five taxon arrays must always be present (use [] when none apply). The "shape_resemblance" field is always a non-empty phrase.

## Taxonomy reference (the source of truth)

`;

let cached: string | null = null;

export function buildSystemPrompt(): string {
  if (cached === null) {
    cached = INSTRUCTIONS + JSON.stringify(taxonomy);
  }
  return cached;
}

/**
 * Render weather conditions at capture time as a prompt block, to be appended to
 * the user message (NOT the cached system prompt — it varies per request). These
 * are PRIORS to help disambiguate altitude- and instability-defined genera, not
 * ground truth: the photo is authoritative. Returns "" when no usable signal is
 * present, so the model isn't handed an empty/misleading block.
 */
export function formatWeatherContext(context?: WeatherContext): string {
  if (!context) return "";

  const lines: string[] = [];
  const cc = context.cloudCoverByLayer;
  if (cc && (cc.low != null || cc.mid != null || cc.high != null)) {
    const parts: string[] = [];
    if (cc.low != null) parts.push(`low ${Math.round(cc.low)}%`);
    if (cc.mid != null) parts.push(`mid ${Math.round(cc.mid)}%`);
    if (cc.high != null) parts.push(`high ${Math.round(cc.high)}%`);
    lines.push(`- Cloud cover by layer: ${parts.join(", ")}`);
  }
  if (context.capeJkg != null) {
    lines.push(
      `- CAPE: ${Math.round(context.capeJkg)} J/kg (higher = more convective instability; favours cumulus/cumulonimbus)`
    );
  }
  if (context.liftedIndex != null) {
    lines.push(
      `- Lifted index: ${context.liftedIndex} (negative = unstable; favours convective development)`
    );
  }
  if (context.surfaceWindKt != null) {
    lines.push(`- Surface wind: ${Math.round(context.surfaceWindKt)} kt`);
  }
  if (context.sunAltitudeDeg != null) {
    lines.push(
      `- Sun altitude: ${Math.round(context.sunAltitudeDeg)}° (≤0 = twilight/night; relevant to noctilucent/nacreous special clouds)`
    );
  }
  if (context.nearestStationMetar) {
    lines.push(`- Nearest station METAR: ${context.nearestStationMetar}`);
  }

  if (lines.length === 0) return "";

  return (
    "\n\nMeteorological context at capture time (PRIORS — the photo remains authoritative; " +
    "use these only to break ties between visually similar genera):\n" +
    lines.join("\n")
  );
}
