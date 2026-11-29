import fs from "node:fs";
import path from "node:path";
import type { Region } from "./constants";

const STANDARD_BED_OCCUPANCY = 0.85;
const DAYS_PER_YEAR = 365;

type CsvRow = Record<string, string>;

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  fields.push(current.trim());
  return fields;
}

export function parseCsv(filePath: string): CsvRow[] {
  const raw = fs
    .readFileSync(filePath, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const lines = raw.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const headers = splitCsvLine(lines[0]);
  const rows: CsvRow[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = splitCsvLine(lines[i]);
    const row: CsvRow = {};
    for (let j = 0; j < headers.length; j += 1) {
      row[headers[j]] = values[j] ?? "";
    }
    rows.push(row);
  }

  return rows;
}

function toNumber(value: string | undefined, fieldName: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric value "${value}" for field "${fieldName}".`);
  }
  return parsed;
}

export function loadRegions(): Region[] {
  const rootDir = process.cwd();

  const countries = parseCsv(path.join(rootDir, "country.csv"));
  const dates = parseCsv(path.join(rootDir, "date.csv"));
  const healthSystems = parseCsv(path.join(rootDir, "health_system.csv"));
  const performances = parseCsv(path.join(rootDir, "fact_health_performance.csv"));
  const workforceRows = parseCsv(path.join(rootDir, "workforce.csv"));

  const ukCountry = countries.find((row) => row.iso3 === "GBR");
  if (!ukCountry) {
    throw new Error('Could not find UK country record (iso3 === "GBR") in country.csv.');
  }
  const ukCountryId = ukCountry.country_id;

  const dateRankById = new Map<string, number>();
  for (const row of dates) {
    const year = toNumber(row.year, "date.year");
    const quarter = toNumber(row.quarter, "date.quarter");
    dateRankById.set(row.date_id, year * 10 + quarter);
  }

  const ukPerformances = performances.filter((row) => row.country_id === ukCountryId);
  if (ukPerformances.length === 0) {
    throw new Error("No UK rows found in fact_health_performance.csv.");
  }

  let latestDateId = ukPerformances[0].date_id;
  let latestDateRank = dateRankById.get(latestDateId) ?? -1;
  for (const row of ukPerformances) {
    const rank = dateRankById.get(row.date_id) ?? -1;
    if (rank > latestDateRank) {
      latestDateRank = rank;
      latestDateId = row.date_id;
    }
  }

  const latestPerfBySystem = new Map<string, CsvRow>();
  for (const row of ukPerformances) {
    if (row.date_id === latestDateId) {
      latestPerfBySystem.set(row.system_id, row);
    }
  }

  const latestWorkforceBySystem = new Map<string, { year: number; row: CsvRow }>();
  for (const row of workforceRows) {
    if (row.country_id !== ukCountryId) continue;
    const surveyYear = toNumber(row.survey_year, "workforce.survey_year");
    const existing = latestWorkforceBySystem.get(row.system_id);
    if (!existing || surveyYear > existing.year) {
      latestWorkforceBySystem.set(row.system_id, { year: surveyYear, row });
    }
  }

  const ukSystems = healthSystems.filter((row) => row.country_id === ukCountryId);
  if (ukSystems.length < 2) {
    throw new Error("Expected at least two UK health systems in health_system.csv.");
  }

  type RawRegion = {
    id: string;
    name: string;
    areaType: string;
    averageLengthOfStay: number;
    readmissionRate: number;
    vacancyRate: number;
    populationThousands: number;
    population: number;
    bedsPer1000: number;
  };

  const rawRegions: RawRegion[] = ukSystems.map((system) => {
    const perf = latestPerfBySystem.get(system.system_id);
    if (!perf) {
      throw new Error(
        `Missing performance row for UK system ${system.system_code} (system_id=${system.system_id}) at date_id=${latestDateId}.`,
      );
    }
    const workforce = latestWorkforceBySystem.get(system.system_id)?.row;
    if (!workforce) {
      throw new Error(
        `Missing workforce row for UK system ${system.system_code} (system_id=${system.system_id}).`,
      );
    }

    const populationThousands = toNumber(
      system.population_thousands,
      "health_system.population_thousands",
    );

    return {
      id: system.system_code,
      name: system.system_name,
      areaType: system.area_type,
      averageLengthOfStay: toNumber(
        perf.avg_length_of_stay_days,
        "fact_health_performance.avg_length_of_stay_days",
      ),
      readmissionRate: toNumber(
        perf.readmission_30d_pct,
        "fact_health_performance.readmission_30d_pct",
      ),
      vacancyRate: toNumber(workforce.vacancy_rate_pct, "workforce.vacancy_rate_pct"),
      populationThousands,
      population: populationThousands * 1000,
      bedsPer1000: toNumber(perf.beds_per_1000, "fact_health_performance.beds_per_1000"),
    };
  });

  const rankedByLos = [...rawRegions].sort((a, b) => {
    if (a.averageLengthOfStay !== b.averageLengthOfStay) {
      return a.averageLengthOfStay - b.averageLengthOfStay;
    }
    if (a.readmissionRate !== b.readmissionRate) {
      return a.readmissionRate - b.readmissionRate;
    }
    return a.id.localeCompare(b.id);
  });

  const bestRegion = rankedByLos[0];
  const secondBestRegion = rankedByLos[1];
  const bestPeerLos = bestRegion.averageLengthOfStay;

  const regions: Region[] = rawRegions.map((item) => {
    const peer = item.id === bestRegion.id ? secondBestRegion : bestRegion;
    const totalBeds = item.bedsPer1000 * item.populationThousands;
    const annualBedDays = totalBeds * DAYS_PER_YEAR * STANDARD_BED_OCCUPANCY;
    const wastedFraction =
      item.averageLengthOfStay > 0
        ? Math.max(0, (item.averageLengthOfStay - bestPeerLos) / item.averageLengthOfStay)
        : 0;
    const wastedBedDaysPerYear = Math.round(annualBedDays * wastedFraction);
    const losGap = item.averageLengthOfStay - peer.averageLengthOfStay;

    const recommendation =
      losGap > 0
        ? {
            action: `${item.name} is losing ${wastedBedDaysPerYear.toLocaleString("en-GB")} bed-days a year because average hospital stays run ${losGap.toFixed(1)} days longer than ${peer.name}. Start by testing earlier morning discharges on two wards for 6 weeks while watching ${item.vacancyRate.toFixed(1)}% staff vacancies.`,
            benchmark: `${peer.name} (${peer.id}) gets patients home in ${peer.averageLengthOfStay.toFixed(1)} days (${peer.readmissionRate.toFixed(1)}% return within 30 days) — check how they handle discharges and patient mix first.`,
          }
        : {
            action: `${item.name} already matches the shortest hospital stay in the UK (${item.averageLengthOfStay.toFixed(1)} days). Focus on cutting the ${item.readmissionRate.toFixed(1)}% of patients returning within 30 days and trimming wasted medicines while watching ${item.vacancyRate.toFixed(1)}% staff vacancies.`,
            benchmark: `${peer.name} (${peer.id}) has ${peer.readmissionRate.toFixed(1)}% of patients returning within 30 days — compare discharge follow-up and patient mix first.`,
          };

    return {
      id: item.id,
      name: item.name,
      areaType: item.areaType,
      averageLengthOfStay: item.averageLengthOfStay,
      readmissionRate: item.readmissionRate,
      vacancyRate: item.vacancyRate,
      wastedBedDaysPerYear,
      population: item.population,
      peerId: peer.id,
      recommendation,
    };
  });

  return regions.sort((a, b) => {
    if (b.wastedBedDaysPerYear !== a.wastedBedDaysPerYear) {
      return b.wastedBedDaysPerYear - a.wastedBedDaysPerYear;
    }
    return a.id.localeCompare(b.id);
  });
}
