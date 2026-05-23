export type AltitudeBandId = "high" | "mid" | "low" | "vertical";

export type RarityId =
  | "common"
  | "uncommon"
  | "rare"
  | "very_rare"
  | "legendary";

export type Composition = "water_droplets" | "ice_crystals" | "water_and_ice";

export interface AltitudeBand {
  id: AltitudeBandId;
  name: string;
  abbreviation: string;
  range_m_polar: [number, number];
  range_m_temperate: [number, number];
  range_m_tropical: [number, number];
}

export interface RarityTier {
  id: RarityId;
  label: string;
  weight: number;
}

interface TaxonBase {
  id: string;
  name: string;
  etymology?: string;
  description: string;
  rarity: RarityId;
  weather_significance?: string;
}

export interface Genus extends TaxonBase {
  abbreviation: string;
  altitude_band: AltitudeBandId;
  composition: Composition;
  valid_species: string[];
  valid_varieties: string[];
  valid_features: string[];
  valid_accessories: string[];
}

export interface Species extends TaxonBase {
  applies_to_genera: string[];
}

export interface Variety extends TaxonBase {
  applies_to_genera: string[];
}

export interface SupplementaryFeature extends TaxonBase {
  applies_to_genera: string[];
}

export interface AccessoryCloud extends TaxonBase {
  applies_to_genera: string[];
}

export interface SpecialCloud extends TaxonBase {
  best_observation?: string;
}

export interface Taxonomy {
  version: string;
  source: string;
  altitude_bands: AltitudeBand[];
  rarity_tiers: RarityTier[];
  genera: Genus[];
  species: Species[];
  varieties: Variety[];
  supplementary_features: SupplementaryFeature[];
  accessory_clouds: AccessoryCloud[];
  special_clouds: SpecialCloud[];
}

export type TaxonKind =
  | "genus"
  | "species"
  | "variety"
  | "feature"
  | "accessory"
  | "special";

export interface TaxonRef {
  kind: TaxonKind;
  id: string;
}

export interface Observation {
  genus: string;
  species: string[];
  varieties: string[];
  features: string[];
  accessories: string[];
}
