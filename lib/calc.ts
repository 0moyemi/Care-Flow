import {
  MEDICINES_EMISSIONS_SHARE,
  UK_MEDICINES_WASTE_GBP,
  UK_NHS_EMISSIONS_TONNES,
  UK_POPULATION,
  WASTED_MEDICINES_EMISSIONS_SHARE,
  type Region,
} from "./constants";

export type Impact = {
  bedDaysRecovered: number;
  extraPatients: number;
  moneySaved: number;
  carbonAvoided: number;
};

export function calculateImpact(
  region: Region,
  peer: Region,
  targetLengthOfStay: number,
  medicineWasteReduction: number,
): Impact {
  const reducibleStay = Math.max(0, region.averageLengthOfStay - peer.averageLengthOfStay);
  const stayImprovement = Math.max(0, region.averageLengthOfStay - targetLengthOfStay);
  const recoveredShare = reducibleStay > 0 ? Math.min(1, stayImprovement / reducibleStay) : 0;
  const bedDaysRecovered = Math.round(region.wastedBedDaysPerYear * recoveredShare);
  const extraPatients = Math.round(bedDaysRecovered / Math.max(targetLengthOfStay, 1));
  const medicineCut = Math.min(50, Math.max(0, medicineWasteReduction)) / 100;
  const regionalPopulationShare = region.population / UK_POPULATION;
  const moneySaved = Math.round(UK_MEDICINES_WASTE_GBP * regionalPopulationShare * medicineCut);
  const carbonAvoided = Math.round(
    UK_NHS_EMISSIONS_TONNES *
      MEDICINES_EMISSIONS_SHARE *
      WASTED_MEDICINES_EMISSIONS_SHARE *
      regionalPopulationShare *
      medicineCut,
  );

  return { bedDaysRecovered, extraPatients, moneySaved, carbonAvoided };
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-GB").format(value);
}

export function formatCurrency(value: number): string {
  if (value >= 1_000_000) {
    return `£${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `£${(value / 1_000).toFixed(0)}k`;
  }
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0,
  }).format(value);
}
