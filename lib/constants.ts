export type Region = {
  id: string;
  name: string;
  areaType: string;
  averageLengthOfStay: number;
  readmissionRate: number;
  vacancyRate: number;
  wastedBedDaysPerYear: number;
  population: number;
  peerId: string;
  recommendation: {
    action: string;
    benchmark: string;
  };
};

export const UK_POPULATION = 68_000_000;
export const UK_MEDICINES_WASTE_GBP = 300_000_000;
export const UK_NHS_EMISSIONS_TONNES = 25_000_000;
export const MEDICINES_EMISSIONS_SHARE = 0.25;
export const WASTED_MEDICINES_EMISSIONS_SHARE = 0.0226;

export const SOURCE_TAGS = {
  synthetic: "Synthetic (10Alytics)",
  syntheticKpi: "Synthetic — 10Alytics",
  medicines: "External — Public NHS/York",
  carbon: "External — Greener NHS",
} as const;

export const MEDICINES_ASSUMPTIONS_NOTE =
  "Medicines spend is apportioned from UK-level NHS/York figures by regional population. (Medicine waste is apportioned from the published UK £300m waste and 25% NHS emissions figures.)";
export const DATA_BADGE = "Data: Synthetic (10Alytics) + External (Public NHS)";
export const DECISION_CAVEAT =
  "Note: Observational patterns show correlation, not proven causation. Human review required before execution.";
