import raw from "../../data/taxonomy.json";
import type {
  AccessoryCloud,
  Genus,
  Observation,
  RarityId,
  RarityTier,
  SpecialCloud,
  Species,
  SupplementaryFeature,
  TaxonKind,
  TaxonRef,
  Taxonomy,
  Variety,
} from "./types";

export const taxonomy: Taxonomy = raw as Taxonomy;

const byId = <T extends { id: string }>(items: T[]): Map<string, T> =>
  new Map(items.map((item) => [item.id, item]));

const genusIndex = byId(taxonomy.genera);
const speciesIndex = byId(taxonomy.species);
const varietyIndex = byId(taxonomy.varieties);
const featureIndex = byId(taxonomy.supplementary_features);
const accessoryIndex = byId(taxonomy.accessory_clouds);
const specialIndex = byId(taxonomy.special_clouds);
const rarityIndex = byId(taxonomy.rarity_tiers);

export const getGenus = (id: string): Genus | undefined => genusIndex.get(id);
export const getSpecies = (id: string): Species | undefined =>
  speciesIndex.get(id);
export const getVariety = (id: string): Variety | undefined =>
  varietyIndex.get(id);
export const getFeature = (id: string): SupplementaryFeature | undefined =>
  featureIndex.get(id);
export const getAccessory = (id: string): AccessoryCloud | undefined =>
  accessoryIndex.get(id);
export const getSpecial = (id: string): SpecialCloud | undefined =>
  specialIndex.get(id);

export const resolve = (
  ref: TaxonRef
):
  | Genus
  | Species
  | Variety
  | SupplementaryFeature
  | AccessoryCloud
  | SpecialCloud
  | undefined => {
  switch (ref.kind) {
    case "genus":
      return getGenus(ref.id);
    case "species":
      return getSpecies(ref.id);
    case "variety":
      return getVariety(ref.id);
    case "feature":
      return getFeature(ref.id);
    case "accessory":
      return getAccessory(ref.id);
    case "special":
      return getSpecial(ref.id);
  }
};

/**
 * The complete set of every collectable taxon ID, tagged by kind.
 * Used to build the Pokedex grid and the collection store.
 */
export const allTaxa: TaxonRef[] = [
  ...taxonomy.genera.map((g): TaxonRef => ({ kind: "genus", id: g.id })),
  ...taxonomy.species.map((s): TaxonRef => ({ kind: "species", id: s.id })),
  ...taxonomy.varieties.map((v): TaxonRef => ({ kind: "variety", id: v.id })),
  ...taxonomy.supplementary_features.map(
    (f): TaxonRef => ({ kind: "feature", id: f.id })
  ),
  ...taxonomy.accessory_clouds.map(
    (a): TaxonRef => ({ kind: "accessory", id: a.id })
  ),
  ...taxonomy.special_clouds.map(
    (s): TaxonRef => ({ kind: "special", id: s.id })
  ),
];

/**
 * Expands an Observation into the flat list of taxa it unlocks, each tagged by
 * kind. The genus slot resolves to kind "genus" or "special" depending on which
 * index the ID lives in. Used by the collection store to record what a sighting
 * adds to the dex.
 */
export const observationToTaxa = (obs: Observation): TaxonRef[] => {
  const refs: TaxonRef[] = [];
  if (getGenus(obs.genus)) {
    refs.push({ kind: "genus", id: obs.genus });
  } else if (getSpecial(obs.genus)) {
    refs.push({ kind: "special", id: obs.genus });
  }
  for (const id of obs.species) refs.push({ kind: "species", id });
  for (const id of obs.varieties) refs.push({ kind: "variety", id });
  for (const id of obs.features) refs.push({ kind: "feature", id });
  for (const id of obs.accessories) refs.push({ kind: "accessory", id });
  return refs;
};

const dexNumberIndex = new Map(
  allTaxa.map((ref, i) => [`${ref.kind}:${ref.id}`, i + 1] as const)
);

/**
 * Fixed dex number for a taxon (1-based position in `allTaxa`), e.g. 15. Stable
 * as long as taxonomy.json keeps its order; undefined for unknown taxa.
 */
export const dexNumber = (kind: TaxonKind, id: string): number | undefined =>
  dexNumberIndex.get(`${kind}:${id}`);

/** "#015"-style label for a dex number. */
export const formatDexNumber = (n: number): string =>
  `#${String(n).padStart(3, "0")}`;

/** Stable string key for a taxon, e.g. "genus:cumulus". */
export const taxonKey = (kind: TaxonKind, id: string): string =>
  `${kind}:${id}`;

export const getRarityTier = (id: RarityId): RarityTier | undefined =>
  rarityIndex.get(id);

/**
 * The rarity of an observation as a whole: the rarest tier among its component
 * taxa (a common genus carrying a legendary feature is, overall, a notable find).
 * Returns undefined only if nothing in the observation resolves.
 */
export const observationRarity = (obs: Observation): RarityTier | undefined => {
  let peak: RarityTier | undefined;
  for (const ref of observationToTaxa(obs)) {
    const taxon = resolve(ref);
    if (!taxon) continue;
    const tier = getRarityTier(taxon.rarity);
    if (tier && (!peak || tier.weight > peak.weight)) peak = tier;
  }
  return peak;
};

/**
 * Human-readable label for an observation, e.g.
 * "Altocumulus stratiformis undulatus with virga" or, for a special cloud,
 * just its name.
 */
export const formatObservation = (obs: Observation): string => {
  const genus = getGenus(obs.genus);
  if (!genus) {
    const special = getSpecial(obs.genus);
    return special ? special.name : obs.genus;
  }
  const parts: string[] = [genus.name];
  for (const id of obs.species) {
    const sp = getSpecies(id);
    if (sp) parts.push(sp.name.toLowerCase());
  }
  for (const id of obs.varieties) {
    const v = getVariety(id);
    if (v) parts.push(v.name.toLowerCase());
  }
  const feats = obs.features
    .map((id) => getFeature(id)?.name.toLowerCase())
    .filter((n): n is string => Boolean(n));
  if (feats.length > 0) parts.push(`with ${feats.join(", ")}`);
  return parts.join(" ");
};

const KIND_LABELS: Record<TaxonKind, string> = {
  genus: "Genus",
  species: "Species",
  variety: "Variety",
  feature: "Supplementary feature",
  accessory: "Accessory cloud",
  special: "Special cloud",
};

export interface TaxonInfo {
  kind: TaxonKind;
  kindLabel: string;
  id: string;
  name: string;
  etymology?: string;
  description: string;
}

/**
 * Expands an observation into the ordered list of component words that make up
 * its classification, each with a human-readable explanation drawn from the
 * taxonomy. Powers the "what does this name mean" breakdown on the detail view.
 */
export const describeObservation = (obs: Observation): TaxonInfo[] => {
  const out: TaxonInfo[] = [];
  for (const ref of observationToTaxa(obs)) {
    const taxon = resolve(ref);
    if (!taxon) continue;
    out.push({
      kind: ref.kind,
      kindLabel: KIND_LABELS[ref.kind],
      id: ref.id,
      name: taxon.name,
      etymology: taxon.etymology,
      description: taxon.description,
    });
  }
  return out;
};

/**
 * Validates that an Observation only references taxa that the WMO Cloud Atlas
 * actually permits for the given genus. A photo classifier should never return
 * combinations like "stratus castellanus" — this is the gate.
 */
export interface ValidationProblem {
  kind: TaxonKind;
  id: string;
  reason: "unknown" | "not_valid_for_genus" | "special_takes_no_subtypes";
}

export const validateObservation = (obs: Observation): ValidationProblem[] => {
  const problems: ValidationProblem[] = [];
  const genus = getGenus(obs.genus);
  if (!genus) {
    // The genus slot may legitimately hold a special cloud (noctilucent,
    // nacreous, flammagenitus, …). These are valid top-level identifications
    // but carry no species/varieties/features/accessories.
    const special = getSpecial(obs.genus);
    if (special) {
      if (
        obs.species.length > 0 ||
        obs.varieties.length > 0 ||
        obs.features.length > 0 ||
        obs.accessories.length > 0
      ) {
        problems.push({
          kind: "special",
          id: obs.genus,
          reason: "special_takes_no_subtypes",
        });
      }
      return problems;
    }
    problems.push({ kind: "genus", id: obs.genus, reason: "unknown" });
    return problems;
  }

  const check = (
    kind: TaxonKind,
    ids: string[],
    allowed: string[],
    exists: (id: string) => unknown
  ) => {
    for (const id of ids) {
      if (!exists(id)) {
        problems.push({ kind, id, reason: "unknown" });
      } else if (!allowed.includes(id)) {
        problems.push({ kind, id, reason: "not_valid_for_genus" });
      }
    }
  };

  check("species", obs.species, genus.valid_species, getSpecies);
  check("variety", obs.varieties, genus.valid_varieties, getVariety);
  check("feature", obs.features, genus.valid_features, getFeature);
  check("accessory", obs.accessories, genus.valid_accessories, getAccessory);

  return problems;
};
