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
    stayGap > 0
      ? `${region.name} (${region.id}) is losing ${formatNumber(region.wastedBedDaysPerYear)} bed-days a year. Cutting stays to ${targetStay.toFixed(1)} days and wasted medicines by ${medicineCut}% can treat +${formatNumber(impact.extraPatients)} more patients, save ${formatCurrency(impact.moneySaved)}, and cut ${formatNumber(impact.carbonAvoided)} t CO2e a year. Start by testing earlier morning discharges on two wards for 6 weeks.`
      : `${region.name} (${region.id}) already matches the shortest UK hospital stay (${region.averageLengthOfStay.toFixed(1)} days). Cutting wasted medicines by ${medicineCut}% can still save ${formatCurrency(impact.moneySaved)} and cut ${formatNumber(impact.carbonAvoided)} t CO2e a year. Start by checking medicine returns and discharge follow-up on two wards for 6 weeks.`;

  const benchmark = `${peer.name} (${peer.id}) gets patients home in ${peer.averageLengthOfStay.toFixed(1)} days (${peer.readmissionRate.toFixed(1)}% return within 30 days) — check how they handle discharges and patient mix first.`;

  const bullets = [
    `Payoff: Treat +${formatNumber(impact.extraPatients)} more patients (${formatNumber(impact.bedDaysRecovered)} bed-days freed), save ${formatCurrency(impact.moneySaved)}, and cut ${formatNumber(impact.carbonAvoided)} t CO2e each year.`,
    `First step: Test earlier morning discharges and a simple medicine-waste check on two wards for 6 weeks without overloading staff (${region.vacancyRate.toFixed(1)}% staff vacancies).`,
    `Check first: Compare how ${peer.name} (${peer.id}, ${peer.averageLengthOfStay.toFixed(1)}-day stay, ${peer.readmissionRate.toFixed(1)}% returning in 30 days) runs discharges and check patient mix — numbers show patterns, not proof.`,
  ];

  return {
    action,
    benchmark,
    bullets,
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
    "Write in dumb-simple, everyday English that a busy hospital boss can read in 10 seconds.",
    "Use ZERO corporate or medical jargon. Never use words like copilot, multidisciplinary, pathways, acuity, escalation frameworks, audit log, stakeholders, or synergy.",
    "STRICT RULE: Use ONLY the exact numbers provided in the user message. NEVER invent, guess, or alter any figures.",
    "Always note that regional numbers show patterns, not proof of cause, and require a real manager to check local patient mix first.",
    'Return ONLY raw valid JSON (no markdown fences, no commentary) with this exact shape: {"action": "...", "benchmark": "...", "bullets": ["...", "...", "..."]}.',
    "Follow this exact order:",
    '1. "action": State the pain and payoff first, then the simple fix in 2–3 short plain sentences (e.g., "Region 09 is losing 970,195 bed-days a year. Cutting stays to 6.9 days treats 70,304 more patients and saves £4.0M. Start by testing earlier morning discharges on two wards for 6 weeks.").',
    '2. "benchmark": One plain-English sentence on why to look at the best peer region and what to check first (e.g., "Region 05 gets patients home in 6.3 days — check how they handle discharges and patient mix first.").',
    '3. "bullets": Exactly 3 short, concrete, jargon-free bullets in this order: [1] Outcome/Payoff using the exact provided numbers, [2] First Step (small practical trial factoring in staff vacancies), [3] What to Check First (patient mix, peer discharge habits, and that patterns are not proof).',
  ].join(" ");

  const userPrompt = [
    "Provided regional numbers (use ONLY these exact numbers):",
    `- Selected Region: ${region.id} (${region.name}, area type: ${region.areaType})`,
    `- Average hospital stay right now: ${region.averageLengthOfStay.toFixed(1)} days`,
    `- Patients returning within 30 days: ${region.readmissionRate.toFixed(1)}%`,
    `- Staff vacancies: ${region.vacancyRate.toFixed(1)}%`,
    `- Wasted bed-days / year: ${formatNumber(region.wastedBedDaysPerYear)}`,
    `- Best peer to compare with: ${peer.id} (${peer.name})`,
    `- Peer average hospital stay: ${peer.averageLengthOfStay.toFixed(1)} days (difference: ${stayGap >= 0 ? "+" : ""}${stayGap.toFixed(1)} days)`,
    `- Peer patients returning within 30 days: ${peer.readmissionRate.toFixed(1)}%`,
    `- Target hospital stay tested: ${targetStay.toFixed(1)} days`,
    `- Medicine waste cut tested: ${medicineCut}%`,
    `- Calculated yearly payoff: ${formatNumber(impact.bedDaysRecovered)} bed-days freed, +${formatNumber(impact.extraPatients)} extra patients treated, ${formatCurrency(impact.moneySaved)} saved, ${formatNumber(impact.carbonAvoided)} t CO2e saved`,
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
