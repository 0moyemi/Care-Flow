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
  synthetic: "Synthetic data (10Alytics)",
  syntheticKpi: "Synthetic data — 10Alytics",
  medicines: "Public NHS / York figures",
  carbon: "Greener NHS figures",
} as const;

export const MEDICINES_ASSUMPTIONS_NOTE =
  "Estimated from published UK figures (£300M wasted NHS medicines and 25% of NHS emissions), scaled by this region's share of the UK population.";
export const DATA_BADGE = "Data: Synthetic UK data (10Alytics) + Public NHS figures";
export const DECISION_CAVEAT =
  "Note: These numbers show patterns, not proof of cause. A real person must review before acting.";
