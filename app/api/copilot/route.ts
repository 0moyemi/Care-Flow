import { NextResponse } from "next/server";
import { formatCurrency, formatNumber, type Impact } from "@/lib/calc";
import type { Region } from "@/lib/constants";

type CopilotRequest = {
  region: Region;
  peer: Region;
  targetStay: number;
  medicineCut: number;
  impact: Impact;
};

type CopilotResponse = {
  action: string;
  benchmark: string;
  bullets: string[];
  source: "anthropic" | "fallback";
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidPayload(body: unknown): body is CopilotRequest {
  if (!body || typeof body !== "object") return false;
  const data = body as Record<string, unknown>;
  const region = data.region as Record<string, unknown> | undefined;
  const peer = data.peer as Record<string, unknown> | undefined;
  const impact = data.impact as Record<string, unknown> | undefined;

  return Boolean(
    region &&
      typeof region.id === "string" &&
      typeof region.name === "string" &&
      isFiniteNumber(region.averageLengthOfStay) &&
      isFiniteNumber(region.readmissionRate) &&
      isFiniteNumber(region.vacancyRate) &&
      isFiniteNumber(region.wastedBedDaysPerYear) &&
      peer &&
      typeof peer.id === "string" &&
      typeof peer.name === "string" &&
      isFiniteNumber(peer.averageLengthOfStay) &&
      isFiniteNumber(peer.readmissionRate) &&
      isFiniteNumber(data.targetStay) &&
      isFiniteNumber(data.medicineCut) &&
      impact &&
      isFiniteNumber(impact.bedDaysRecovered) &&
      isFiniteNumber(impact.extraPatients) &&
      isFiniteNumber(impact.moneySaved) &&
      isFiniteNumber(impact.carbonAvoided),
  );
}

function buildFallbackPlan(payload: CopilotRequest): CopilotResponse {
  const { region, peer, targetStay, medicineCut, impact } = payload;
  const stayGap = Math.max(0, region.averageLengthOfStay - peer.averageLengthOfStay);

  const action =
    region.recommendation?.action ||
    (stayGap > 0
      ? `Pilot structured morning discharge reviews in ${region.name} (${region.id}) to address the ${stayGap.toFixed(1)}-day stay gap while accounting for ${region.vacancyRate.toFixed(1)}% clinical vacancies.`
      : `Maintain discharge pathways in ${region.name} (${region.id}) and review 30-day readmissions (${region.readmissionRate.toFixed(1)}%) under ${region.vacancyRate.toFixed(1)}% clinical vacancies.`);

  const benchmark =
    region.recommendation?.benchmark ||
    `Use ${peer.id} (${peer.name}, ${peer.averageLengthOfStay.toFixed(1)}-day average stay, ${peer.readmissionRate.toFixed(1)}% readmissions) as a comparator and check patient case mix before setting ward targets.`;

  const impactBullet = `Annual estimate at ${targetStay.toFixed(1)}-day stay target and ${medicineCut}% medicine waste cut: +${formatNumber(impact.extraPatients)} extra patients (${formatNumber(impact.bedDaysRecovered)} bed-days recovered) · ${formatCurrency(impact.moneySaved)} saved · ${formatNumber(impact.carbonAvoided)} t CO2e avoided.`;

  return {
    action,
    benchmark,
    bullets: [action, benchmark, impactBullet],
    source: "fallback",
  };
}

function parseModelJson(rawText: string): { action: string; benchmark: string; bullets: string[] } | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const candidates = [cleaned];
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const action = typeof parsed.action === "string" ? parsed.action.trim() : "";
      const benchmark = typeof parsed.benchmark === "string" ? parsed.benchmark.trim() : "";
      const bullets = Array.isArray(parsed.bullets)
        ? parsed.bullets
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
        : [];

      if (action && benchmark && bullets.length > 0) {
        return { action, benchmark, bullets: bullets.slice(0, 3) };
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!isValidPayload(body)) {
    return NextResponse.json({ error: "Missing or invalid simulation fields." }, { status: 400 });
  }

  const fallback = buildFallbackPlan(body);
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json(fallback, { status: 200 });
  }

  const { region, peer, targetStay, medicineCut, impact } = body;
  const stayGap = region.averageLengthOfStay - peer.averageLengthOfStay;
  const model = process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-5-5";

  const systemPrompt = [
    "You are an NHS and regional health operations advisor supporting human managers.",
    "STRICT RULE: Use ONLY the exact numbers provided in the user message. NEVER invent, extrapolate, or modify any figures, percentages, bed counts, or savings.",
    "Frame regional comparisons carefully as observational correlation, never proven causation, and note case-mix and local clinical review where relevant.",
    'Return ONLY raw valid JSON (no markdown fences, no commentary) with this exact shape: {"action": "...", "benchmark": "...", "bullets": ["...", "...", "..."]}.',
    "Make each bullet concise (one crisp sentence): bullet 1 = recommended operational pilot/intervention accounting for vacancies; bullet 2 = why the peer is a useful benchmark and what local factors to check first; bullet 3 = exact projected annual impact using the provided figures.",
  ].join(" ");

  const userPrompt = [
    "Provided regional simulation data (use ONLY these numbers):",
    `- Selected Region: ${region.id} (${region.name}, area type: ${region.areaType})`,
    `- Selected Average Length of Stay: ${region.averageLengthOfStay.toFixed(1)} days`,
    `- Selected 30-Day Readmission Rate: ${region.readmissionRate.toFixed(1)}%`,
    `- Selected Clinical Vacancy Rate: ${region.vacancyRate.toFixed(1)}%`,
    `- Selected Estimated Wasted Bed-Days / Year: ${formatNumber(region.wastedBedDaysPerYear)}`,
    `- Benchmark Peer: ${peer.id} (${peer.name})`,
    `- Peer Average Length of Stay: ${peer.averageLengthOfStay.toFixed(1)} days (gap: ${stayGap >= 0 ? "+" : ""}${stayGap.toFixed(1)} days)`,
    `- Peer 30-Day Readmission Rate: ${peer.readmissionRate.toFixed(1)}%`,
    `- Selected Target Length of Stay: ${targetStay.toFixed(1)} days`,
    `- Selected Medicine Waste Reduction: ${medicineCut}%`,
    `- Pre-calculated Annual Impact: ${formatNumber(impact.bedDaysRecovered)} bed-days recovered, +${formatNumber(impact.extraPatients)} extra patients treated, ${formatCurrency(impact.moneySaved)} saved, ${formatNumber(impact.carbonAvoided)} t CO2e avoided`,
  ].join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return NextResponse.json(fallback, { status: 200 });
    }

    const data = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };

    const textBlock = (data.content ?? []).find(
      (block) => block.type === "text" && typeof block.text === "string",
    );

    if (!textBlock?.text) {
      return NextResponse.json(fallback, { status: 200 });
    }

    const parsed = parseModelJson(textBlock.text);
    if (!parsed) {
      return NextResponse.json(fallback, { status: 200 });
    }

    return NextResponse.json(
      {
        action: parsed.action,
        benchmark: parsed.benchmark,
        bullets: parsed.bullets,
        source: "anthropic",
      } satisfies CopilotResponse,
      { status: 200 },
    );
  } catch {
    return NextResponse.json(fallback, { status: 200 });
  } finally {
    clearTimeout(timeout);
  }
}
