"use client";

import {
  ArrowDownRight,
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  Download,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  DECISION_CAVEAT,
  MEDICINES_ASSUMPTIONS_NOTE,
  MEDICINES_EMISSIONS_SHARE,
  SOURCE_TAGS,
  UK_MEDICINES_WASTE_GBP,
  type Region,
} from "@/lib/constants";
import { calculateImpact, formatCurrency, formatNumber } from "@/lib/calc";

type DecisionStatus = "Approved" | "Rejected";
type SavedDecision = {
  id: number;
  timestamp: Date;
  regionCode: string;
  regionName: string;
  targetStay: number;
  medicineCut: number;
  patients: number;
  money: number;
  carbon: number;
  status: DecisionStatus;
  notes: string;
};

type ActionPlan = {
  action: string;
  benchmark: string;
  bullets: string[];
  source: "anthropic" | "fallback";
};

function AnimatedValue({
  value,
  format,
}: {
  value: number;
  format: (number: number) => string;
}) {
  const [shown, setShown] = useState(value);

  useEffect(() => {
    const from = shown;
    const distance = value - from;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || distance === 0) {
      setShown(value);
      return;
    }

    let frame = 0;
    let startTime: number | undefined;
    const animate = (time: number) => {
      if (startTime === undefined) startTime = time;
      const progress = Math.min((time - startTime) / 420, 1);
      const eased = 1 - (1 - progress) ** 3;
      setShown(Math.round(from + distance * eased));
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
    // Keep the previous rendered value as the starting point for the glide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return <>{format(shown)}</>;
}

function RankedTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: Region }[];
}) {
  if (!active || !payload?.length) return null;
  const region = payload[0].payload;
  return (
    <div className="rank-tooltip">
      <strong>{region.id} · {region.name}</strong>
      <span>{formatNumber(region.wastedBedDaysPerYear)} wasted bed-days / year</span>
    </div>
  );
}

function getMidpointStay(region: Region, peer: Region): number {
  const minStay = Math.min(peer.averageLengthOfStay, region.averageLengthOfStay);
  const maxStay = Math.max(peer.averageLengthOfStay, region.averageLengthOfStay);
  return Number(((minStay + maxStay) / 2).toFixed(1));
}

export default function CareFlowDashboard({ regions }: { regions: Region[] }) {
  const initialRegion = regions[0];
  const initialPeer =
    regions.find((item) => item.id === initialRegion?.peerId) ?? initialRegion;

  const [regionId, setRegionId] = useState(initialRegion?.id ?? "");
  const [targetStay, setTargetStay] = useState(
    initialRegion && initialPeer ? getMidpointStay(initialRegion, initialPeer) : 6.5,
  );
  const [medicineCut, setMedicineCut] = useState(10);
  const [mathOpen, setMathOpen] = useState(false);
  const [planReady, setPlanReady] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [aiPlan, setAiPlan] = useState<ActionPlan | null>(null);
  const [managerNotes, setManagerNotes] = useState("");
  const [decisions, setDecisions] = useState<SavedDecision[]>([]);
  const [toast, setToast] = useState("");
  const [toastStatus, setToastStatus] = useState<DecisionStatus>("Approved");
  const [isScrolled, setIsScrolled] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutClosing, setAboutClosing] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [confirming, setConfirming] = useState<DecisionStatus | null>(null);
  const planScrollPosition = useRef<number | null>(null);
  const confirmTimeout = useRef<number | null>(null);
  const aboutCloseTimeout = useRef<number | null>(null);
  const copilotRequestId = useRef(0);

  const region = regions.find((item) => item.id === regionId) ?? regions[0];
  const peer = regions.find((item) => item.id === region.peerId) ?? region;
  const peerStay = peer.averageLengthOfStay;
  const targetMinimum = Math.min(peerStay, region.averageLengthOfStay);
  const targetMaximum = Math.max(peerStay, region.averageLengthOfStay);
  const impact = useMemo(
    () => calculateImpact(region, peer, targetStay, medicineCut),
    [region, peer, targetStay, medicineCut],
  );
  const rankedRegions = useMemo(
    () => [...regions].sort((a, b) => b.wastedBedDaysPerYear - a.wastedBedDaysPerYear).slice(0, 10),
    [regions],
  );
  const worstRegion = rankedRegions[0] ?? region;
  const topFiveRegions = rankedRegions.slice(0, 5);
  const worstRegionPeer = regions.find((item) => item.id === worstRegion.peerId) ?? peer;
  const readmissionDifference = region.readmissionRate - peer.readmissionRate;
  const wastedBedDaysDifference = region.wastedBedDaysPerYear - peer.wastedBedDaysPerYear;
  const stayDifference = region.averageLengthOfStay - peerStay;

  useEffect(() => {
    copilotRequestId.current += 1;
    setTargetStay(Number(((targetMinimum + targetMaximum) / 2).toFixed(1)));
    setPlanReady(false);
    setGenerating(false);
    setAiPlan(null);
    setManagerNotes("");
  }, [region.id, targetMaximum, targetMinimum]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    let ticking = false;
    const updateScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        setIsScrolled(window.scrollY > 24);
        ticking = false;
      });
    };
    updateScroll();
    window.addEventListener("scroll", updateScroll, { passive: true });

    return () => window.removeEventListener("scroll", updateScroll);
  }, []);

  useEffect(() => {
    const syncAboutHash = () => {
      if (window.location.hash === "#about") {
        if (aboutCloseTimeout.current !== null) window.clearTimeout(aboutCloseTimeout.current);
        setAboutClosing(false);
        setAboutOpen(true);
      } else if (aboutOpen) {
        setAboutClosing(true);
        aboutCloseTimeout.current = window.setTimeout(() => {
          setAboutOpen(false);
          setAboutClosing(false);
        }, 240);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && window.location.hash === "#about") {
        window.history.back();
      }
    };
    syncAboutHash();
    window.addEventListener("hashchange", syncAboutHash);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("hashchange", syncAboutHash);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [aboutOpen]);

  useEffect(() => {
    // Mobile-only layout tweaks (e.g. narrower chart labels). Desktop keeps its defaults.
    const query = window.matchMedia("(max-width: 767px)");
    const sync = () => setIsMobile(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!aboutOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [aboutOpen]);

  useEffect(() => () => {
    if (confirmTimeout.current !== null) window.clearTimeout(confirmTimeout.current);
    if (aboutCloseTimeout.current !== null) window.clearTimeout(aboutCloseTimeout.current);
  }, []);

  useLayoutEffect(() => {
    if (!planReady || planScrollPosition.current === null) return;
    window.scrollTo({ top: planScrollPosition.current, behavior: "instant" });
    planScrollPosition.current = null;
  }, [planReady]);

  function chooseRegion(id: string) {
    setRegionId(id);
  }

  function invalidatePlan() {
    copilotRequestId.current += 1;
    setPlanReady(false);
    setGenerating(false);
    setAiPlan(null);
  }

  function buildLocalFallbackPlan(): ActionPlan {
    const stayGap = Math.max(0, region.averageLengthOfStay - peer.averageLengthOfStay);
    const action =
      stayGap > 0
        ? `${region.name} (${region.id}) is losing ${formatNumber(region.wastedBedDaysPerYear)} bed-days a year. Cutting stays to ${targetStay.toFixed(1)} days and wasted medicines by ${medicineCut}% can treat +${formatNumber(impact.extraPatients)} more patients, save ${formatCurrency(impact.moneySaved)}, and cut ${formatNumber(impact.carbonAvoided)} t CO2e a year. Start by testing earlier morning discharges on two wards for 6 weeks.`
        : `${region.name} (${region.id}) already matches the shortest UK stay (${region.averageLengthOfStay.toFixed(1)} days). Cutting wasted medicines by ${medicineCut}% can still save ${formatCurrency(impact.moneySaved)} and cut ${formatNumber(impact.carbonAvoided)} t CO2e a year. Start by checking medicine returns and discharge follow-up on two wards for 6 weeks.`;
    const benchmark = `${peer.name} (${peer.id}) gets patients home in ${peer.averageLengthOfStay.toFixed(1)} days (${peer.readmissionRate.toFixed(1)}% return within 30 days) — check how they handle discharges and patient mix first.`;
    return {
      action,
      benchmark,
      bullets: [
        `Payoff: Treat +${formatNumber(impact.extraPatients)} more patients (${formatNumber(impact.bedDaysRecovered)} bed-days freed), save ${formatCurrency(impact.moneySaved)}, and cut ${formatNumber(impact.carbonAvoided)} t CO2e each year.`,
        `First step: Test earlier morning discharges and a simple medicine-waste check on two wards for 6 weeks without overloading staff (${region.vacancyRate.toFixed(1)}% staff vacancies).`,
        `Check first: Compare how ${peer.name} (${peer.id}, ${peer.averageLengthOfStay.toFixed(1)}-day stay, ${peer.readmissionRate.toFixed(1)}% returning in 30 days) runs discharges and check patient mix — numbers show patterns, not proof.`,
      ],
      source: "fallback",
    };
  }

  async function generatePlan() {
    if (generating) return;
    const requestId = ++copilotRequestId.current;
    planScrollPosition.current = window.scrollY;
    setGenerating(true);
    setPlanReady(false);
    setAiPlan(null);

    try {
      const response = await fetch("/api/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          region,
          peer,
          targetStay,
          medicineCut,
          impact,
        }),
      });

      if (!response.ok) {
        throw new Error(`Plan request failed with status ${response.status}`);
      }

      const data = (await response.json()) as Partial<ActionPlan>;
      const bullets = Array.isArray(data.bullets)
        ? data.bullets.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        : [];
      const plan: ActionPlan =
        typeof data.action === "string" &&
          typeof data.benchmark === "string" &&
          bullets.length > 0
          ? {
            action: data.action,
            benchmark: data.benchmark,
            bullets,
            source: data.source === "anthropic" ? "anthropic" : "fallback",
          }
          : buildLocalFallbackPlan();

      if (requestId !== copilotRequestId.current) return;
      setAiPlan(plan);
      setGenerating(false);
      setPlanReady(true);
    } catch {
      if (requestId !== copilotRequestId.current) return;
      setAiPlan(buildLocalFallbackPlan());
      setGenerating(false);
      setPlanReady(true);
    }
  }

  function recordDecision(status: DecisionStatus) {
    if (!planReady) return;
    const row: SavedDecision = {
      id: Date.now(),
      timestamp: new Date(),
      regionCode: region.id,
      regionName: region.name,
      targetStay,
      medicineCut,
      patients: impact.extraPatients,
      money: impact.moneySaved,
      carbon: impact.carbonAvoided,
      status,
      notes: managerNotes.trim(),
    };
    setDecisions((current) => [row, ...current]);
    setPlanReady(false);
    setAiPlan(null);
    setManagerNotes("");
    setToastStatus(status);
    setToast(status === "Approved" ? "Decision approved and saved below." : "Decision rejected and saved below.");
    setConfirming(status);
    if (confirmTimeout.current !== null) window.clearTimeout(confirmTimeout.current);
    confirmTimeout.current = window.setTimeout(() => setConfirming(null), 420);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("proof")?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }

  function exportCsv() {
    if (decisions.length === 0) return;
    const headers = [
      "Time",
      "Region",
      "Target stay (days)",
      "Medicine cut (%)",
      "Expected payoff (Patients / £ / CO2e)",
      "Decision",
      "Notes",
    ];
    const records = decisions.map((row) => [
      row.timestamp.toISOString(),
      `${row.regionCode} — ${row.regionName}`,
      row.targetStay.toFixed(1),
      String(row.medicineCut),
      `${row.patients} patients / ${formatCurrency(row.money)} / ${formatNumber(row.carbon)} t CO2e`,
      row.status,
      row.notes,
    ]);
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csv = [headers, ...records].map((record) => record.map(escape).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "careflow-saved-decisions.csv";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function closeAbout() {
    if (window.location.hash === "#about") window.history.back();
    else {
      setAboutClosing(true);
      aboutCloseTimeout.current = window.setTimeout(() => {
        setAboutOpen(false);
        setAboutClosing(false);
      }, 240);
    }
  }

  if (!region) return null;

  const fallbackPlan = buildLocalFallbackPlan();
  const activePlan = aiPlan ?? fallbackPlan;

  return (
    <>
      <header
        className={`sticky top-0 z-20 w-full border-b border-[#c6c8be] bg-[#ffffff] transition-shadow ${isScrolled
            ? "shadow-[0_4px_16px_rgba(23,35,30,0.1)]"
            : "shadow-[0_2px_8px_rgba(23,35,30,0.06)]"
          }`}
      >
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-[34px]">
          <div className="flex flex-row items-center justify-between gap-3 py-2.5 md:gap-6 md:py-3">
            <div className="flex min-w-0 items-center justify-between gap-4">
              <a
                className="brand"
                href="#problem"
                aria-label="CareFlow home"
              >
                <span className="brand-name">CareFlow</span>
                <span className="hidden text-xs leading-snug text-[#394840] md:block lg:text-[13px]">
                  Find wasted hospital beds &amp; medicines — and see the payoff of fixing them
                </span>
              </a>
            </div>

            <div className="flex shrink-0 items-center gap-2 md:contents">
              <label className="relative flex w-auto shrink-0 items-center border border-[var(--line)] bg-[#fbfaf6] transition-colors hover:border-[#b4b9ae] focus-within:border-[#7c877f] md:w-auto md:min-w-[300px] lg:min-w-[340px]">
                <span className="sr-only">Choose a region</span>
                <span
                  className="pointer-events-none flex min-h-[38px] items-center pl-3 pr-8 text-[14px] font-semibold tabular-nums text-[#17231e] md:hidden"
                  aria-hidden="true"
                >
                  {region.id}
                </span>
                <select
                  value={regionId}
                  onChange={(event) => chooseRegion(event.target.value)}
                  aria-label="Choose a region"
                  className="min-h-[44px] w-full cursor-pointer appearance-none border-0 bg-transparent py-2 pl-3 pr-10 text-[15px] text-[#17231e] outline-none ring-0 hover:bg-[#f2f1eb] focus:outline-none focus:ring-0 max-md:absolute max-md:inset-0 max-md:min-h-0 max-md:opacity-0 md:min-h-[42px]"
                >
                  {regions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id} — {item.name}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 text-[#17231e] max-md:right-2.5"
                />
              </label>

              <a
                className="inline-flex min-h-[38px] shrink-0 items-center rounded-sm border border-[#b8bbb0] px-2.5 text-xs font-semibold text-[#17231e] no-underline transition-colors hover:bg-[#efeee7] md:hidden"
                href="#about"
              >
                About
              </a>
            </div>
          </div>

          <div
            className="hidden flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[var(--line)] py-1.5 text-xs text-[#263a30] md:flex"
            aria-label="Always-visible data context"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 border border-[#dfc3bc] bg-[#f4e9e6] px-2.5 py-0.5 text-xs text-[#263a30]">
                <span>Clinical Vacancies:</span>
                <strong className="font-bold tabular-nums text-[#9c422f]">
                  {region.vacancyRate.toFixed(1)}%
                </strong>
              </span>
              <span className="hidden text-[#b8bdb4] md:inline" aria-hidden="true">|</span>
              <span className="md:hidden">Data: Synthetic (10Alytics) + Public NHS</span>
              <span className="hidden md:inline">Data: Synthetic (10Alytics) + External (Public NHS)</span>
            </div>

            <a
              className="hidden shrink-0 items-center rounded-sm border border-[#b8bbb0] px-2.5 py-0.5 text-xs font-semibold text-[#17231e] no-underline transition-colors hover:bg-[#efeee7] md:inline-flex"
              href="#about"
            >
              About
            </a>
          </div>
        </div>
      </header>

      <main className="page overflow-x-hidden">
        <section className={`screen problem-screen bg-[#f7f6f1]${confirming === "Rejected" ? " decision-rejected" : ""}`} id="problem" aria-labelledby="problem-title">
          <div className="screen-inner">
            <div className="problem-layout">
              <div className="problem-copy">
                <div
                  className="mb-7 flex w-full flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--line)] pb-4 md:hidden"
                  aria-label="Data context"
                >
                  <span className="inline-flex items-center gap-1.5 border border-[#dfc3bc] bg-[#f4e9e6] px-2.5 py-1 text-xs text-[#263a30]">
                    <span>Clinical Vacancies</span>
                    <strong className="font-bold tabular-nums text-[#9c422f]">
                      {region.vacancyRate.toFixed(1)}%
                    </strong>
                  </span>
                  <span className="text-[11px] leading-snug text-[#4a5a51]">
                    Synthetic (10Alytics) + Public NHS data
                  </span>
                </div>
                <p className="section-index text-[12px] font-semibold uppercase tracking-[0.12em]">
                  <span className="section-index-num text-[#9c422f]">01</span>
                  <span aria-hidden="true">·</span>
                  <span>The Problem</span>
                </p>
                <h1 id="problem-title" className="problem-heading">
                  Where beds are being wasted (and who to copy)
                </h1>
                <div className="hero-headline" aria-label="Wasted bed-days each year">
                  <span className="hero-number"><AnimatedValue value={region.wastedBedDaysPerYear} format={formatNumber} /></span>
                  <span className="hero-unit">wasted bed-days each year</span>
                </div>
                <p className="supporting-line max-md:hidden">
                  {region.id} · {region.name} compared with best peer {peer.id} · {peer.name}.
                </p>

                <div
                  className="mt-8 w-full border border-[var(--line)] bg-[#fbfaf6] md:hidden"
                  aria-label="Region and best peer comparison"
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_76px_76px] items-end gap-x-3 border-b border-[var(--line)] px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#4a5a51]">
                    <span>vs best peer</span>
                    <span className="text-right text-[#9c422f]">{region.id}</span>
                    <span className="text-right text-[#245c3e]">{peer.id}</span>
                  </div>
                  {[
                    {
                      label: "Average stay",
                      mine: `${region.averageLengthOfStay.toFixed(1)} d`,
                      theirs: `${peerStay.toFixed(1)} d`,
                      better: stayDifference <= 0,
                      delta: `${stayDifference > 0 ? "+" : "−"}${Math.abs(stayDifference).toFixed(1)} days ${stayDifference > 0 ? "longer" : "shorter"}`,
                    },
                    {
                      label: "Return within 30 days",
                      mine: `${region.readmissionRate.toFixed(1)}%`,
                      theirs: `${peer.readmissionRate.toFixed(1)}%`,
                      better: readmissionDifference <= 0,
                      delta: `${readmissionDifference > 0 ? "+" : "−"}${Math.abs(readmissionDifference).toFixed(1)} pts ${readmissionDifference > 0 ? "higher" : "lower"}`,
                    },
                    {
                      label: "Wasted bed-days / yr",
                      mine: formatNumber(region.wastedBedDaysPerYear),
                      theirs: formatNumber(peer.wastedBedDaysPerYear),
                      better: wastedBedDaysDifference <= 0,
                      delta: `${wastedBedDaysDifference > 0 ? "+" : "−"}${formatNumber(Math.abs(wastedBedDaysDifference))} ${wastedBedDaysDifference > 0 ? "more" : "fewer"}`,
                    },
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="grid grid-cols-[minmax(0,1fr)_76px_76px] items-start gap-x-3 border-b border-[#e2e2d8] px-4 py-3.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <span className="block text-[14px] leading-snug text-[#26372e]">{row.label}</span>
                        <span className={`mt-1 block text-[12px] leading-snug ${row.better ? "text-[#245c3e]" : "text-[#9c422f]"}`}>
                          {row.delta}
                        </span>
                      </div>
                      <span className="text-right text-[15px] font-bold tabular-nums text-[#17231e]">{row.mine}</span>
                      <span className="text-right text-[15px] tabular-nums text-[#46564d]">{row.theirs}</span>
                    </div>
                  ))}
                </div>

                <div className="metric-list max-md:hidden" aria-label="Region and peer comparison">
                  <div className="metric-row">
                    <span>Average hospital stay</span>
                    <span>
                      <strong>{region.averageLengthOfStay.toFixed(1)} days</strong>
                      <span className="metric-vs"> vs {peerStay.toFixed(1)} days</span>
                      <span className={`metric-delta ${stayDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {stayDifference > 0 ? "+" : "−"}{Math.abs(stayDifference).toFixed(1)} days {stayDifference > 0 ? "longer" : "shorter"}
                      </span>
                    </span>
                  </div>
                  <div className="metric-row">
                    <span>Patients returning within 30 days</span>
                    <span>
                      <strong>{region.readmissionRate.toFixed(1)}%</strong>
                      <span className="metric-vs"> vs {`${peer.readmissionRate.toFixed(1)}%`}</span>
                      <span className={`metric-delta ${readmissionDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {readmissionDifference > 0 ? "+" : "−"}{Math.abs(readmissionDifference).toFixed(1)} pts {readmissionDifference > 0 ? "higher" : "lower"}
                      </span>
                    </span>
                  </div>
                  <div className="metric-row">
                    <span>Wasted bed-days / year</span>
                    <span>
                      <strong>{formatNumber(region.wastedBedDaysPerYear)}</strong>
                      <span className="metric-vs"> vs {formatNumber(peer.wastedBedDaysPerYear)}</span>
                      <span className={`metric-delta ${wastedBedDaysDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {wastedBedDaysDifference > 0 ? "+" : "−"}{formatNumber(Math.abs(wastedBedDaysDifference))} {wastedBedDaysDifference > 0 ? "more" : "fewer"}
                      </span>
                    </span>
                  </div>
                </div>
                <a className="text-action problem-action" href="#fix">Test a fix <ArrowRight size={17} /></a>
              </div>

              <aside className="ranking" aria-labelledby="ranking-title">
                <div className="ranking-heading">
                  <div>
                    <h2 id="ranking-title">Bed-Day Waste Radar</h2>
                    <p>Top 10 regions · biggest waste first · click any bar</p>
                  </div>
                  <span className="source-tag">{SOURCE_TAGS.synthetic}</span>
                </div>
                <div className="ranking-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={rankedRegions}
                      layout="vertical"
                      margin={{ top: 3, right: isMobile ? 60 : 68, bottom: 3, left: isMobile ? 0 : 3 }}
                      barCategoryGap="24%"
                      onClick={(event) => {
                        const clicked = event?.activePayload?.[0]?.payload as Region | undefined;
                        if (clicked) chooseRegion(clicked.id);
                      }}
                    >
                      <CartesianGrid horizontal={false} stroke="#deded6" />
                      <XAxis type="number" hide />
                      <YAxis
                        type="category"
                        dataKey="id"
                        axisLine={false}
                        tickLine={false}
                        width={isMobile ? 68 : 92}
                        tick={{ fill: "#26312d", fontSize: isMobile ? 13 : 14 }}
                        interval={0}
                      />
                      <Tooltip content={<RankedTooltip />} cursor={{ fill: "#eeece4" }} />
                      <Bar dataKey="wastedBedDaysPerYear" radius={[0, 3, 3, 0]} isAnimationActive={false}>
                        {rankedRegions.map((item) => (
                          <Cell
                            key={item.id}
                            className="rank-bar"
                            fill={item.id === region.id ? "#a64935" : "#b7b9b1"}
                            cursor="pointer"
                          />
                        ))}
                        <LabelList
                          dataKey="wastedBedDaysPerYear"
                          position="right"
                          formatter={(value: number | string | undefined) => formatNumber(Number(value ?? 0))}
                          fill="#26312d"
                          fontSize={isMobile ? 13 : 14}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </aside>

              <a className="mobile-cta" href="#fix">
                Test a fix <ArrowRight size={18} aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        <section className="screen fix-screen border-t border-[var(--line)] bg-[#eceae0]" id="fix" aria-labelledby="fix-title">
          <div className="screen-inner">
            <div className="section-heading">
              <p className="section-index text-[12px] font-semibold uppercase tracking-[0.12em]">
                <span className="section-index-num text-[#245c3e]">02</span>
                <span aria-hidden="true">·</span>
                <span>Test a Fix</span>
              </p>
              <h2 id="fix-title">Test a fix: see the payoff</h2>
              <p className="supporting-line">Move either slider to see how many more patients you can treat, plus the money and carbon saved.</p>
            </div>

            <div className="simulator">
              <div className="impact-results" aria-label="Estimated yearly payoff">
                <article className="money-result">
                  <h3>Money saved / year</h3>
                  <div className="money-number">
                    <AnimatedValue value={impact.moneySaved} format={formatCurrency} />
                  </div>
                  <p className="source-tag">{SOURCE_TAGS.medicines}</p>
                </article>
                <div className="secondary-results">
                  <article className="secondary-result">
                    <h3>Extra patients treated / year</h3>
                    <p className="secondary-value">+<AnimatedValue value={impact.extraPatients} format={formatNumber} /></p>
                    <p className="source-tag">{SOURCE_TAGS.syntheticKpi}</p>
                  </article>
                  <article className="secondary-result">
                    <h3>Carbon saved / year</h3>
                    <p className="secondary-value"><AnimatedValue value={impact.carbonAvoided} format={formatNumber} /> <span>t CO2e</span></p>
                    <p className="source-tag">{SOURCE_TAGS.carbon}</p>
                  </article>
                </div>
              </div>

              <div className="simulator-controls">
                <div className="slider-control">
                  <label htmlFor="target-stay">
                    <span>Cut average stay to (days)</span>
                    <output htmlFor="target-stay">{targetStay.toFixed(1)} days</output>
                  </label>
                  <p>Best peer: {peerStay.toFixed(1)} days · Right now: {region.averageLengthOfStay.toFixed(1)} days</p>
                  <input
                    id="target-stay"
                    className="range"
                    type="range"
                    min={targetMinimum}
                    max={targetMaximum}
                    step="0.1"
                    value={targetStay}
                    style={{ "--range-progress": `${((targetStay - targetMinimum) / Math.max(0.1, targetMaximum - targetMinimum)) * 100}%` } as CSSProperties}
                    onChange={(event) => {
                      setTargetStay(Number(event.target.value));
                      invalidatePlan();
                    }}
                  />
                </div>
                <div className="slider-control">
                  <label htmlFor="medicine-cut">
                    <span>Cut wasted medicines by (%)</span>
                    <output htmlFor="medicine-cut">{medicineCut}%</output>
                  </label>
                  <p>Pick a reduction target between 0% and 50%.</p>
                  <input
                    id="medicine-cut"
                    className="range"
                    type="range"
                    min="0"
                    max="50"
                    step="1"
                    value={medicineCut}
                    style={{ "--range-progress": `${medicineCut * 2}%` } as CSSProperties}
                    onChange={(event) => {
                      setMedicineCut(Number(event.target.value));
                      invalidatePlan();
                    }}
                  />
                </div>
                <button className="math-toggle" onClick={() => setMathOpen((open) => !open)} aria-expanded={mathOpen}>
                  How these numbers are worked out <ChevronDown className={mathOpen ? "rotate" : ""} size={18} />
                </button>
                {mathOpen && (
                  <div className="math-panel">
                    <div><strong>Extra patients treated</strong><p>Wasted bed-days × share of the stay gap closed ÷ new target stay.</p><p className="source-tag">{SOURCE_TAGS.syntheticKpi}</p></div>
                    <div><strong>Money saved</strong><p>{formatCurrency(UK_MEDICINES_WASTE_GBP)} UK wasted medicines × this region&apos;s share of UK population × your medicine cut.</p><p className="source-tag">{SOURCE_TAGS.medicines}</p></div>
                    <div><strong>Carbon saved</strong><p>{MEDICINES_EMISSIONS_SHARE * 100}% of UK NHS emissions (2.26% wasted) × this region&apos;s share of UK population × your medicine cut.</p><p className="source-tag">{SOURCE_TAGS.carbon}</p></div>
                    <p className="assumptions-note">{MEDICINES_ASSUMPTIONS_NOTE}</p>
                  </div>
                )}
              </div>
            </div>
            <a className="text-action fix-action" href="#decision">Get a plain-English plan <ArrowRight size={17} /></a>
          </div>
        </section>

        <section className={`screen decision-screen border-t border-[var(--line)] bg-[#f7f6f1]${confirming === "Approved" ? " decision-approved" : ""}${confirming === "Rejected" ? " decision-rejected" : ""}`} id="decision" aria-labelledby="decision-title">
          <div className="screen-inner decision-inner">
            <div className="section-heading">
              <p className="section-index text-[12px] font-semibold uppercase tracking-[0.12em]">
                <span className="section-index-num text-[#51447c]">03</span>
                <span aria-hidden="true">·</span>
                <span>Decide</span>
              </p>
              <h2 id="decision-title">Get a plan &amp; decide</h2>
              <p className="supporting-line">Read the payoff and first step in 10 seconds. Nothing is saved until you click Approve or Reject.</p>
            </div>

            <div className="decision-layout">
              <div className={`copilot${planReady ? " revealed" : ""}`}>
                <div className="copilot-top">
                  <span className="ai-mark"><Sparkles size={18} /> Plain-English Plan</span>
                  <span>
                    {aiPlan?.source === "anthropic"
                      ? `AI draft · ${SOURCE_TAGS.synthetic}`
                      : aiPlan?.source === "fallback"
                        ? `Built-in draft · ${SOURCE_TAGS.synthetic}`
                        : `Ready to write · ${SOURCE_TAGS.synthetic}`}
                  </span>
                </div>
                {!planReady && !generating && (
                  <div className="copilot-empty">
                    <h3>Ready when you are.</h3>
                    <p>Turn your numbers into a short, jargon-free plan you can read in 10 seconds.</p>
                    <button className="ai-button" onClick={(event) => { event.currentTarget.blur(); void generatePlan(); }}>
                      Write Action Plan <ArrowRight size={18} />
                    </button>
                  </div>
                )}
                {generating && (
                  <div className="thinking" role="status" aria-live="polite">
                    <span className="thinking-mark"><Sparkles size={19} /></span>
                    <div>
                      <h3>Writing your plain-English plan</h3>
                      <p>Checking the payoff and best peer…</p>
                    </div>
                  </div>
                )}
                {planReady && (
                  <div className="recommendation">
                    <h3>Your 10-second plan</h3>
                    <p className="plan-lead">{activePlan.action}</p>
                    <ul>
                      {activePlan.bullets.map((bullet, index) => (
                        <li key={`${region.id}-${index}`}>{bullet}</li>
                      ))}
                    </ul>
                    <p className="plan-benchmark"><strong>Who to copy:</strong> {activePlan.benchmark}</p>
                    <p className="source-line">{DECISION_CAVEAT}</p>
                  </div>
                )}
              </div>

              <div className="manager-decision">
                <label htmlFor="manager-notes">Your notes (optional)</label>
                <textarea
                  id="manager-notes"
                  value={managerNotes}
                  onChange={(event) => setManagerNotes(event.target.value)}
                  placeholder="Why are you approving or rejecting this?"
                />
                <p className="caveat">{DECISION_CAVEAT}</p>
                {!planReady && (
                  <p className="decision-hint">Write the action plan above to unlock Approve and Reject.</p>
                )}
                <div className="decision-buttons">
                  <button className="reject-button" onClick={() => recordDecision("Rejected")} disabled={!planReady}>
                    Reject <X size={17} />
                  </button>
                  <button className="approve-button" onClick={() => recordDecision("Approved")} disabled={!planReady}>
                    Approve &amp; Save Decision <Check size={18} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className={`screen proof-screen border-t border-[var(--line)] bg-[#e6e4d9]${confirming ? ` proof-${confirming.toLowerCase()}` : ""}`} id="proof" aria-labelledby="proof-title">
          <div className="screen-inner">
            <div className="proof-heading">
              <div>
                <p className="section-index text-[12px] font-semibold uppercase tracking-[0.12em]">
                  <span className="section-index-num text-[#17231e]">04</span>
                  <span aria-hidden="true">·</span>
                  <span>Saved Decisions</span>
                </p>
                <h2 id="proof-title">Saved Manager Decisions</h2>
                <p className="supporting-line">Nothing changes until a person approves it. Every decision is saved here.</p>
              </div>
              <button className="export-button" onClick={exportCsv} disabled={decisions.length === 0}>
                <Download size={18} /> Download CSV
              </button>
            </div>

            {decisions.length === 0 ? (
              <div className="empty-audit">
                <p>No decisions saved yet. Test a fix above, write a plan, and click Approve or Reject to save it here.</p>
              </div>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Region</th>
                      <th>Target stay (days)</th>
                      <th>Medicine cut (%)</th>
                      <th>Expected payoff (Patients / £ / CO2e)</th>
                      <th>Decision</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisions.map((row) => (
                      <tr className="audit-table-row" key={row.id}>
                        <td>{row.timestamp.toLocaleString("en-GB")}</td>
                        <td>{row.regionCode} · {row.regionName}</td>
                        <td>{row.targetStay.toFixed(1)}</td>
                        <td>{row.medicineCut}%</td>
                        <td>+{formatNumber(row.patients)} / {formatCurrency(row.money)} / {formatNumber(row.carbon)} t</td>
                        <td><span className={`status ${row.status.toLowerCase()}`}>{row.status}</span></td>
                        <td>{row.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>

      {toast && <div className={`toast ${toastStatus.toLowerCase()}`} role="status">{toast}</div>}
      {aboutOpen && (
        <div
          className={`about-overlay${aboutClosing ? " is-closing" : ""}`}
          id="about"
          role="dialog"
          aria-modal="true"
          aria-labelledby="about-title"
        >
          <div className="sticky top-0 z-20 w-full border-b border-[#c6c8be] bg-[#ffffff] shadow-[0_2px_8px_rgba(23,35,30,0.06)]">
            <div className="mx-auto flex w-full max-w-[1160px] items-center justify-between gap-4 px-6 py-3 md:px-10 md:py-3.5">
              <a
                className="brand"
                href="#problem"
                onClick={closeAbout}
                aria-label="CareFlow home"
              >
                <span className="brand-name">CareFlow</span>
                <span className="hidden text-xs leading-snug text-[#394840] sm:block lg:text-[13px]">
                  Find wasted hospital beds &amp; medicines — and see the payoff of fixing them
                </span>
              </a>

              <button
                type="button"
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-[#b8bbb0] bg-[#ffffff] px-3.5 py-1.5 text-sm font-semibold text-[#17231e] transition-colors hover:bg-[#efeee7]"
                onClick={closeAbout}
                aria-label="Close About"
              >
                Close <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <section className="w-full bg-[#f7f6f1] py-16 md:py-24">
            <div className="mx-auto grid w-full max-w-[1160px] grid-cols-1 items-center gap-10 px-6 md:px-10 lg:grid-cols-[minmax(0,1.08fr)_minmax(340px,0.92fr)] lg:gap-14">
              <div>
                <p className="mb-4 text-xs font-semibold uppercase tracking-[0.12em] text-[#394840]">
                  ABOUT CAREFLOW
                </p>
                <h1
                  id="about-title"
                  className="about-serif text-[40px] font-normal leading-[1.04] tracking-[-0.045em] text-[#17231e] sm:text-[52px] lg:text-[62px]"
                >
                  <span className="block">Stop wasting beds.</span>
                  <span className="block">
                    Treat{" "}
                    <span className="text-[#245c3e] underline decoration-[#245c3e]/40 underline-offset-8">
                      more patients.
                    </span>
                  </span>
                </h1>
                <p className="mt-6 max-w-[560px] text-[17px] leading-[1.55] text-[#35463c]">
                  CareFlow shows which regions are losing hospital bed-days, what fixing it is worth in patients, pounds, and carbon, and logs only the decisions a real manager approves.
                </p>
                <button
                  type="button"
                  className="mt-8 inline-flex cursor-pointer items-center gap-2.5 border-0 bg-[#245c3e] px-6 py-3.5 text-base font-semibold text-white transition-colors hover:bg-[#1d4b32]"
                  onClick={() => {
                    closeAbout();
                    window.setTimeout(() => document.getElementById("problem")?.scrollIntoView({ behavior: "smooth" }), 250);
                  }}
                >
                  Open CareFlow <ArrowRight size={18} aria-hidden="true" />
                </button>
              </div>

              <div className="border border-[#d3d4ca] bg-[#fbfaf6] p-6 shadow-[0_12px_32px_rgba(23,35,30,0.08)] sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#394840]">
                  <span className="font-semibold tracking-[0.01em]">
                    {worstRegion.id} · {worstRegion.name}
                  </span>
                  <span className="shrink-0 border border-[#dfc3bc] bg-[#f4e9e6] px-2 py-0.5 text-[11px] font-semibold text-[#9c422f]">
                    Highest UK waste
                  </span>
                </div>
                <strong className="about-serif mt-4 block text-[48px] font-normal leading-none tracking-[-0.055em] tabular-nums text-[#9c422f] sm:text-[64px]">
                  {formatNumber(worstRegion.wastedBedDaysPerYear)}
                </strong>
                <p className="about-serif mt-2 text-[20px] text-[#17231e]">
                  wasted bed-days each year
                </p>

                <div
                  className="mt-6 space-y-2.5 border-t border-[#e2e2d8] pt-5"
                  aria-label="Top 5 regions by wasted bed-days"
                >
                  {topFiveRegions.map((item, idx) => {
                    const pct = Math.max(
                      18,
                      Math.round((item.wastedBedDaysPerYear / Math.max(1, worstRegion.wastedBedDaysPerYear)) * 100),
                    );
                    return (
                      <div key={item.id} className="grid grid-cols-[62px_minmax(0,1fr)_auto] items-center gap-3">
                        <span className={`text-xs tabular-nums ${idx === 0 ? "font-bold text-[#9c422f]" : "text-[#46564d]"}`}>
                          {item.id}
                        </span>
                        <div className="h-2.5 w-full bg-[#efeee7]">
                          <div
                            className={`about-bar-fill h-full ${idx === 0 ? "bg-[#9c422f]" : "bg-[#b7b9b1]"}`}
                            style={{ width: `${pct}%`, animationDelay: `${idx * 45}ms` }}
                          />
                        </div>
                        <span className={`text-xs tabular-nums ${idx === 0 ? "font-semibold text-[#17231e]" : "text-[#54635a]"}`}>
                          {formatNumber(item.wastedBedDaysPerYear)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          <section className="w-full border-t border-[#d3d4ca] bg-[#eceae0] py-16 md:py-20">
            <div className="mx-auto w-full max-w-[1160px] px-6 md:px-10">
              <h2 className="about-serif mb-8 text-[32px] font-normal leading-[1.1] tracking-[-0.04em] text-[#17231e] md:mb-10 md:text-[40px]">
                The payoff
              </h2>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                <article className="border border-[#d3d4ca] bg-[#fbfaf6] p-7 shadow-[0_6px_20px_rgba(23,35,30,0.05)]">
                  <div className="mb-6 flex items-center justify-between">
                    <span className="about-serif text-2xl font-bold tabular-nums text-[#9c422f]">01</span>
                    <BarChart3 size={18} className="text-[#9c422f]" aria-hidden="true" />
                  </div>
                  <h3 className="about-serif text-[24px] font-normal leading-snug tracking-[-0.025em] text-[#17231e]">
                    Spot the waste
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-[1.55] text-[#35463c]">
                    See which region loses the most bed-days and which peer gets patients home faster.
                  </p>
                </article>

                <article className="border border-[#d3d4ca] bg-[#fbfaf6] p-7 shadow-[0_6px_20px_rgba(23,35,30,0.05)]">
                  <div className="mb-6 flex items-center justify-between">
                    <span className="about-serif text-2xl font-bold tabular-nums text-[#245c3e]">02</span>
                    <SlidersHorizontal size={18} className="text-[#245c3e]" aria-hidden="true" />
                  </div>
                  <h3 className="about-serif text-[24px] font-normal leading-snug tracking-[-0.025em] text-[#17231e]">
                    See the payoff
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-[1.55] text-[#35463c]">
                    Move two sliders to see extra patients treated, money saved, and carbon cut.
                  </p>
                </article>

                <article className="border border-[#d3d4ca] bg-[#fbfaf6] p-7 shadow-[0_6px_20px_rgba(23,35,30,0.05)]">
                  <div className="mb-6 flex items-center justify-between">
                    <span className="about-serif text-2xl font-bold tabular-nums text-[#51447c]">03</span>
                    <ShieldCheck size={18} className="text-[#51447c]" aria-hidden="true" />
                  </div>
                  <h3 className="about-serif text-[24px] font-normal leading-snug tracking-[-0.025em] text-[#17231e]">
                    Decide with proof
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-[1.55] text-[#35463c]">
                    Read a 10-second plain-English plan, approve or reject it, and download your saved record.
                  </p>
                </article>
              </div>
            </div>
          </section>

          <section className="w-full border-t border-[#d3d4ca] bg-[#f7f6f1] py-16 md:py-24">
            <div className="mx-auto w-full max-w-[1160px] px-6 md:px-10">
              <h2 className="about-serif mb-12 text-[32px] font-normal leading-[1.1] tracking-[-0.04em] text-[#17231e] md:mb-16 md:text-[40px]">
                How it{" "}
                <span className="inline-block border-b-2 border-[#245c3e] pb-1">works</span>
              </h2>

              <div className="space-y-16 md:space-y-24">
                <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2 md:gap-16">
                  <div
                    className="border border-[#d3d4ca] bg-[#fbfaf6] p-7 shadow-[0_10px_28px_rgba(23,35,30,0.07)]"
                    aria-hidden="true"
                  >
                    <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#e2e2d8]">
                      <span className="about-serif text-[18px] text-[#17231e]">Bed-Day Waste Radar</span>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#46564d]">
                        12 UK regions
                      </span>
                    </div>
                    <div className="mt-5 space-y-3">
                      <div className="grid grid-cols-[62px_minmax(0,1fr)_auto] items-center gap-3">
                        <span className="text-xs font-bold tabular-nums text-[#9c422f]">{worstRegion.id}</span>
                        <div className="h-3 w-full bg-[#efeee7]">
                          <div className="h-full w-full bg-[#9c422f]" />
                        </div>
                        <span className="text-xs font-bold tabular-nums text-[#9c422f]">
                          {formatNumber(worstRegion.wastedBedDaysPerYear)}
                        </span>
                      </div>
                      {topFiveRegions.slice(1, 4).map((item) => {
                        const pct = Math.max(
                          24,
                          Math.round((item.wastedBedDaysPerYear / Math.max(1, worstRegion.wastedBedDaysPerYear)) * 100),
                        );
                        return (
                          <div key={item.id} className="grid grid-cols-[62px_minmax(0,1fr)_auto] items-center gap-3">
                            <span className="text-xs tabular-nums text-[#46564d]">{item.id}</span>
                            <div className="h-3 w-full bg-[#efeee7]">
                              <div className="h-full bg-[#b7b9b1]" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-xs tabular-nums text-[#54635a]">
                              {formatNumber(item.wastedBedDaysPerYear)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#e2e2d8] pt-4">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 bg-[#245c3e]" />
                        <span className="text-xs font-bold tabular-nums text-[#245c3e]">{worstRegionPeer.id}</span>
                        <span className="text-xs text-[#46564d]">Benchmark peer</span>
                      </div>
                      <span className="border border-[#bed5c6] bg-[#e6efe9] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#245c3e]">
                        {worstRegionPeer.averageLengthOfStay.toFixed(1)} days best peer
                      </span>
                    </div>
                  </div>

                  <div>
                    <span className="about-serif block text-3xl font-bold tabular-nums text-[#9c422f]">01</span>
                    <h3 className="about-serif mt-3 text-[28px] font-normal leading-[1.15] tracking-[-0.035em] text-[#17231e] md:text-[32px]">
                      Find the biggest leak
                    </h3>
                    <p className="mt-3.5 max-w-[460px] text-[16px] leading-[1.6] text-[#35463c]">
                      CareFlow ranks all 12 UK regions by wasted hospital bed-days and pairs each region with its #1 performing peer so you immediately see who to copy.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2 md:gap-16">
                  <div
                    className="border border-[#d3d4ca] bg-[#fbfaf6] p-6 shadow-[0_10px_28px_rgba(23,35,30,0.07)] sm:p-7 md:order-2"
                    aria-hidden="true"
                  >
                    <div className="grid grid-cols-1 gap-4 border-b border-[#e2e2d8] pb-5 sm:grid-cols-2">
                      <div>
                        <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#46564d]">
                          Money saved / year
                        </span>
                        <strong className="about-serif mt-1.5 block text-[28px] font-normal leading-none tracking-[-0.04em] tabular-nums text-[#245c3e] sm:text-[32px]">
                          £4.0M saved
                        </strong>
                      </div>
                      <div className="border-t border-[#e2e2d8] pt-4 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                        <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#46564d]">
                          Extra capacity
                        </span>
                        <strong className="about-serif mt-1.5 block text-[24px] font-normal leading-none tracking-[-0.04em] tabular-nums text-[#17231e] sm:text-[28px]">
                          +70,304 patients
                        </strong>
                      </div>
                    </div>

                    <div className="mt-5 space-y-5">
                      <div>
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#17231e]">Cut average stay to</span>
                          <span className="font-bold tabular-nums text-[#245c3e]">6.9 days</span>
                        </div>
                        <div className="relative h-1.5 w-full bg-[#d7d7ce]">
                          <div className="h-full w-1/2 bg-[#245c3e]" />
                          <span className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#fbfaf6] bg-[#245c3e] shadow-sm" />
                        </div>
                      </div>

                      <div>
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#17231e]">Cut wasted medicines by</span>
                          <span className="font-bold tabular-nums text-[#245c3e]">15%</span>
                        </div>
                        <div className="relative h-1.5 w-full bg-[#d7d7ce]">
                          <div className="h-full w-[30%] bg-[#245c3e]" />
                          <span className="absolute left-[30%] top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#fbfaf6] bg-[#245c3e] shadow-sm" />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="md:order-1">
                    <span className="about-serif block text-3xl font-bold tabular-nums text-[#245c3e]">02</span>
                    <h3 className="about-serif mt-3 text-[28px] font-normal leading-[1.15] tracking-[-0.035em] text-[#17231e] md:text-[32px]">
                      Test a realistic fix
                    </h3>
                    <p className="mt-3.5 max-w-[460px] text-[16px] leading-[1.6] text-[#35463c]">
                      Test shorter stays and lower medicine waste with two interactive sliders. Every patient, pound, and carbon estimate updates live using transparent math.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2 md:gap-16">
                  <div
                    className="border border-[#d3d4ca] border-l-[3px] border-l-[#51447c] bg-[#fbfaf6] p-7 shadow-[0_10px_28px_rgba(23,35,30,0.07)]"
                    aria-hidden="true"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#e2e2d8] pb-3.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] text-[#51447c]">
                        <Sparkles size={14} /> Plain-English Plan
                      </span>
                      <span className="text-[11px] font-semibold text-[#46564d]">Human review required</span>
                    </div>

                    <p className="about-serif mt-4 text-[18px] leading-[1.35] text-[#17231e]">
                      Pilot morning discharge huddles on two high-stay wards in {worstRegion.id} to close half the stay gap with {worstRegionPeer.id}.
                    </p>
                    <ul className="mt-3.5 space-y-1.5 pl-4 text-xs leading-relaxed text-[#35463c] list-disc">
                      <li>Projected payoff: +70,304 extra patients and £4.0M saved per year.</li>
                      <li>Safeguard: Review clinical vacancy load before setting ward targets.</li>
                    </ul>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#e2e2d8] pt-4">
                      <span className="inline-flex items-center gap-1.5 border border-[#bed5c6] bg-[#e1ece1] px-2.5 py-1 text-xs font-bold text-[#214f34]">
                        Approved <Check size={13} />
                      </span>
                      <span className="inline-flex items-center gap-1.5 border border-[#b8bbb0] bg-[#f7f6f1] px-2.5 py-1 text-xs font-semibold text-[#17231e]">
                        <Download size={13} /> Download CSV
                      </span>
                    </div>
                  </div>

                  <div>
                    <span className="about-serif block text-3xl font-bold tabular-nums text-[#51447c]">03</span>
                    <h3 className="about-serif mt-3 text-[28px] font-normal leading-[1.15] tracking-[-0.035em] text-[#17231e] md:text-[32px]">
                      Review, approve, and export
                    </h3>
                    <p className="mt-3.5 max-w-[460px] text-[16px] leading-[1.6] text-[#35463c]">
                      AI only suggests—nothing is ever logged automatically. Decisions are saved only after a human approves or rejects them, with one-click CSV export.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <footer className="w-full bg-[#17231e] py-14 text-[#cfd6d1] md:py-16">
            <div className="mx-auto w-full max-w-[1160px] px-6 md:px-10">
              <h2 className="about-serif text-[26px] font-normal tracking-[-0.03em] text-[#f7f6f1] md:text-[30px]">
                Where the numbers come from
              </h2>
              <p className="mt-4 text-[15px] leading-[1.6] text-[#f7f6f1]/90">
                Patients &amp; bed-days: Synthetic UK data (10Alytics) · Money: Public NHS / York · Carbon: Greener NHS
              </p>
              <p className="mt-2 max-w-[700px] text-sm leading-[1.6] text-[#cfd6d1]">
                These numbers show patterns, not proof of cause. Nothing is saved until a person approves it.
              </p>

              <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/15 pt-6">
                <span className="text-sm text-[#cfd6d1]">CareFlow · Built by Team White Wing</span>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-2 border border-white/30 bg-transparent px-4 py-2 text-sm font-medium text-[#f7f6f1] transition-colors hover:bg-white/10"
                  onClick={() => {
                    closeAbout();
                    window.setTimeout(() => document.getElementById("problem")?.scrollIntoView({ behavior: "smooth" }), 250);
                  }}
                >
                  Back to CareFlow <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </footer>
        </div>
      )}
    </>
  );
}
