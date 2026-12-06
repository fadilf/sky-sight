/**
 * CloudDex progress: the single 56-taxon total (every genus, species, variety,
 * feature, accessory and special cloud in the WMO taxonomy), broken down by
 * kind and by rarity. Everything is derived from the set of collected taxon
 * keys (`getCollectedKeys`), so it always agrees with the Dex count.
 */
import { allTaxa, getRarityTier, resolve, taxonKey, taxonomy } from "../taxonomy";
import type { RarityId, TaxonKind } from "../taxonomy/types";
import type { RetroPalette } from "../theme/retro";

export interface KindItem {
  kind: TaxonKind;
  id: string;
  name: string;
  got: boolean;
}

export interface KindGroup {
  kind: TaxonKind;
  label: string;
  total: number;
  got: number;
  items: KindItem[];
}

export interface RarityGroup {
  id: RarityId;
  label: string;
  total: number;
  got: number;
}

export interface DexProgress {
  total: number;
  got: number;
  groups: KindGroup[];
  rarity: RarityGroup[];
}

/** Display order of the bar's groups (matches allTaxa order). */
export const KIND_ORDER: { kind: TaxonKind; label: string; short: string }[] = [
  { kind: "genus", label: "Genera", short: "Genera" },
  { kind: "species", label: "Species", short: "Species" },
  { kind: "variety", label: "Varieties", short: "Varieties" },
  { kind: "feature", label: "Features", short: "Features" },
  { kind: "accessory", label: "Accessory clouds", short: "Accessory" },
  { kind: "special", label: "Special clouds", short: "Special" },
];

/** Palette colour for each kind's group in the split bar. */
export const kindColor = (colors: RetroPalette, kind: TaxonKind): string => {
  switch (kind) {
    case "genus":
      return colors.yellow;
    case "species":
      return colors.sky;
    case "variety":
      return colors.green;
    case "feature":
      return colors.paper;
    case "accessory":
      return colors.muted;
    case "special":
      return colors.red;
  }
};

/** Palette colour for a rarity tier label/bar. */
export const rarityColor = (colors: RetroPalette, id: RarityId): string => {
  switch (id) {
    case "common":
      return colors.white;
    case "uncommon":
      return colors.green;
    case "rare":
      return colors.sky;
    case "very_rare":
      return colors.yellow;
    case "legendary":
      return colors.red;
  }
};

export const computeProgress = (collected: Set<string>): DexProgress => {
  const groups: KindGroup[] = KIND_ORDER.map(({ kind, label }) => {
    const items = allTaxa
      .filter((ref) => ref.kind === kind)
      .map((ref) => ({
        kind,
        id: ref.id,
        name: resolve(ref)?.name ?? ref.id,
        got: collected.has(taxonKey(ref.kind, ref.id)),
      }));
    return { kind, label, total: items.length, got: items.filter((i) => i.got).length, items };
  });

  const rarity: RarityGroup[] = taxonomy.rarity_tiers.map((tier) => ({
    id: tier.id,
    label: tier.label,
    total: 0,
    got: 0,
  }));
  for (const ref of allTaxa) {
    const id = resolve(ref)?.rarity;
    const row = rarity.find((r) => r.id === id);
    if (!row) continue;
    row.total += 1;
    if (collected.has(taxonKey(ref.kind, ref.id))) row.got += 1;
  }

  return {
    total: allTaxa.length,
    got: groups.reduce((n, g) => n + g.got, 0),
    groups,
    rarity: rarity.filter((r) => r.total > 0),
  };
};

/** Remaining taxa whose rarity weight is at least "rare". */
export const remainingRareOrRarer = (p: DexProgress): number =>
  p.rarity
    .filter((r) => (getRarityTier(r.id)?.weight ?? 0) >= 3)
    .reduce((n, r) => n + (r.total - r.got), 0);
