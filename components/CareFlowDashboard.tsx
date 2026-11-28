"use client";

import {
  ArrowDownRight,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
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
  DATA_BADGE,
  DECISION_CAVEAT,
  MEDICINES_ASSUMPTIONS_NOTE,
  MEDICINES_EMISSIONS_SHARE,
  SOURCE_TAGS,
  UK_MEDICINES_WASTE_GBP,
  type Region,
} from "@/lib/constants";
import { calculateImpact, formatCurrency, formatNumber } from "@/lib/calc";

type AuditStatus = "Approved" | "Rejected";
type AuditRow = {
  id: number;
  timestamp: Date;
  regionCode: string;
  regionName: string;
  targetStay: number;
  medicineCut: number;
  patients: number;
  money: number;
  carbon: number;
  status: AuditStatus;
  notes: string;
};

type CopilotPlan = {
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
  const [aiPlan, setAiPlan] = useState<CopilotPlan | null>(null);
  const [managerNotes, setManagerNotes] = useState("");
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [toast, setToast] = useState("");
  const [toastStatus, setToastStatus] = useState<AuditStatus>("Approved");
  const [isScrolled, setIsScrolled] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutClosing, setAboutClosing] = useState(false);
  const [activeSection, setActiveSection] = useState("problem");
  const [confirming, setConfirming] = useState<AuditStatus | null>(null);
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
    const sections = document.querySelectorAll<HTMLElement>(".screen");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            setActiveSection((entry.target as HTMLElement).id);
          }
        }
      },
      { threshold: [0.12, 0.2] },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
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

  function buildLocalFallbackPlan(): CopilotPlan {
    return {
      action: region.recommendation.action,
      benchmark: region.recommendation.benchmark,
      bullets: [
        region.recommendation.action,
        region.recommendation.benchmark,
        `Annual estimate: +${formatNumber(impact.extraPatients)} patients · ${formatCurrency(impact.moneySaved)} · ${formatNumber(impact.carbonAvoided)} t CO2e.`,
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
        throw new Error(`Copilot request failed with status ${response.status}`);
      }

      const data = (await response.json()) as Partial<CopilotPlan>;
      const bullets = Array.isArray(data.bullets)
        ? data.bullets.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        : [];
      const plan: CopilotPlan =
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

  function recordDecision(status: AuditStatus) {
    if (!planReady) return;
    const row: AuditRow = {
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
    setAudit((current) => [row, ...current]);
    setPlanReady(false);
    setAiPlan(null);
    setManagerNotes("");
    setToastStatus(status);
    setToast(status === "Approved" ? "Action approved and added to the audit log." : "Action rejected and recorded for review.");
    setConfirming(status);
    if (confirmTimeout.current !== null) window.clearTimeout(confirmTimeout.current);
    confirmTimeout.current = window.setTimeout(() => setConfirming(null), 420);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("proof")?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  function exportCsv() {
    if (audit.length === 0) return;
    const headers = [
      "Timestamp",
      "Region",
      "Target Stay (days)",
      "Medicine Waste Cut (%)",
      "Projected Impact (Patients / £ / CO2e)",
      "Status",
      "Manager Notes",
    ];
    const records = audit.map((row) => [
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
    link.download = "careflow-human-approval-audit.csv";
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

  const recommendationBullets =
    aiPlan && aiPlan.bullets.length > 0
      ? aiPlan.bullets
      : [
          region.recommendation.action,
          region.recommendation.benchmark,
          `Annual estimate: +${formatNumber(impact.extraPatients)} patients · ${formatCurrency(impact.moneySaved)} · ${formatNumber(impact.carbonAvoided)} t CO2e.`,
        ];

  return (
    <>
      <header className={`site-header${isScrolled ? " scrolled" : ""}`}>
        <div className="header-main">
          <a className="brand" href="#problem" aria-label="CareFlow home">
            <span className="brand-name">CareFlow</span>
            <span className="brand-subtitle">Regional Capacity &amp; Waste Copilot</span>
          </a>
          <label className="region-control">
            <span className="sr-only">Region Selector</span>
            <select value={regionId} onChange={(event) => chooseRegion(event.target.value)} aria-label="Region Selector">
              {regions.map((item) => (
                <option key={item.id} value={item.id}>{item.id} — {item.name}</option>
              ))}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </label>
          <a className="about-link" href="#about">About</a>
        </div>
        <div className="trust-bar" aria-label="Always-visible data context">
          <span>Clinical Vacancies: {region.vacancyRate.toFixed(1)}%</span>
          <span>{DATA_BADGE}</span>
        </div>
      </header>

      <main className="page">
        <section className={`screen problem-screen${confirming === "Rejected" ? " decision-rejected" : ""}`} id="problem" aria-labelledby="problem-title">
          <div className="screen-inner">
            <div className="problem-layout">
              <div className="problem-copy">
                <p className="section-index">01 · Problem</p>
                <h1 id="problem-title" className="hero-headline">
                  <span className="hero-number"><AnimatedValue value={region.wastedBedDaysPerYear} format={formatNumber} /></span>
                  <span className="hero-unit">bed-days wasted each year</span>
                </h1>
                <p className="supporting-line">
                  {region.id} · {region.name} compared with its best peer, {peer.id} · {peer.name}.
                </p>
                <div className="metric-list" aria-label="Region and peer comparison">
                  <div className="metric-row">
                    <span>Average Length of Stay (days)</span>
                    <span>
                      <strong>{region.averageLengthOfStay.toFixed(1)}</strong>
                      <span className="metric-vs"> vs {peerStay.toFixed(1)}</span>
                      <span className={`metric-delta ${stayDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {stayDifference > 0 ? "+" : "−"}{Math.abs(stayDifference).toFixed(1)} days {stayDifference > 0 ? "gap" : "lower"}
                      </span>
                    </span>
                  </div>
                  <div className="metric-row">
                    <span>30-Day Readmission Rate (%)</span>
                    <span>
                      <strong>{region.readmissionRate.toFixed(1)}%</strong>
                      <span className="metric-vs"> vs {`${peer.readmissionRate.toFixed(1)}%`}</span>
                      <span className={`metric-delta ${readmissionDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {readmissionDifference > 0 ? "+" : "−"}{Math.abs(readmissionDifference).toFixed(1)} pts {readmissionDifference > 0 ? "higher" : "lower"}
                      </span>
                    </span>
                  </div>
                  <div className="metric-row">
                    <span>Estimated Wasted Bed-Days / Year</span>
                    <span>
                      <strong>{formatNumber(region.wastedBedDaysPerYear)}</strong>
                      <span className="metric-vs"> vs {formatNumber(peer.wastedBedDaysPerYear)}</span>
                      <span className={`metric-delta ${wastedBedDaysDifference <= 0 ? "better" : ""}`}>
                        <ArrowDownRight size={15} /> {wastedBedDaysDifference > 0 ? "+" : "−"}{formatNumber(Math.abs(wastedBedDaysDifference))} {wastedBedDaysDifference > 0 ? "more" : "fewer"}
                      </span>
                    </span>
                  </div>
                </div>
                <a className="text-action" href="#fix">Model the opportunity <ArrowRight size={17} /></a>
              </div>

              <aside className="ranking" aria-labelledby="ranking-title">
                <div className="ranking-heading">
                  <div>
                    <h2 id="ranking-title">Bed-Day Waste Radar</h2>
                    <p>Top 10 regions · highest waste first</p>
                  </div>
                  <span className="source-tag">{SOURCE_TAGS.synthetic}</span>
                </div>
                <div className="ranking-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={rankedRegions}
                      layout="vertical"
                      margin={{ top: 3, right: 68, bottom: 3, left: 3 }}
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
                        width={92}
                        tick={{ fill: "#26312d", fontSize: 14 }}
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
                          fontSize={14}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </aside>
            </div>
          </div>
        </section>

        <section className="screen fix-screen" id="fix" aria-labelledby="fix-title">
          <div className="screen-inner">
            <div className="section-heading">
              <p className="section-index">02 · Fix</p>
              <h2 id="fix-title">What could change be worth?</h2>
              <p className="supporting-line">Adjust a realistic target. The estimate responds as you move.</p>
            </div>

            <div className="simulator">
              <div className="impact-results" aria-label="Estimated annual impact">
                <article className="money-result">
                  <h3>Estimated Money Saved / Year</h3>
                  <div className="money-number">
                    <AnimatedValue value={impact.moneySaved} format={formatCurrency} />
                  </div>
                  <p className="source-tag">{SOURCE_TAGS.medicines}</p>
                </article>
                <div className="secondary-results">
                  <article className="secondary-result">
                    <h3>Extra Patients Treated / Year</h3>
                    <p className="secondary-value">+<AnimatedValue value={impact.extraPatients} format={formatNumber} /></p>
                    <p className="source-tag">{SOURCE_TAGS.syntheticKpi}</p>
                  </article>
                  <article className="secondary-result">
                    <h3>Carbon Avoided / Year</h3>
                    <p className="secondary-value"><AnimatedValue value={impact.carbonAvoided} format={formatNumber} /> <span>t CO2e</span></p>
                    <p className="source-tag">{SOURCE_TAGS.carbon}</p>
                  </article>
                </div>
              </div>

              <div className="simulator-controls">
                <div className="slider-control">
                  <label htmlFor="target-stay">
                    <span>Target Length of Stay (days)</span>
                    <output htmlFor="target-stay">{targetStay.toFixed(1)} days</output>
                  </label>
                  <p>Peer benchmark: {peerStay.toFixed(1)} days · Current: {region.averageLengthOfStay.toFixed(1)} days</p>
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
                    <span>Medicine Waste Reduction (%)</span>
                    <output htmlFor="medicine-cut">{medicineCut}%</output>
                  </label>
                  <p>Set a reduction target between 0% and 50%.</p>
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
                  Show Math &amp; Assumptions <ChevronDown className={mathOpen ? "rotate" : ""} size={18} />
                </button>
                {mathOpen && (
                  <div className="math-panel">
                    <div><strong>Extra patients</strong><p>Estimated wasted bed-days × share of the peer stay gap addressed ÷ target stay.</p><p className="source-tag">{SOURCE_TAGS.syntheticKpi}</p></div>
                    <div><strong>Money saved</strong><p>{formatCurrency(UK_MEDICINES_WASTE_GBP)} UK medicines waste × regional population share × medicine waste reduction.</p><p className="source-tag">{SOURCE_TAGS.medicines}</p></div>
                    <div><strong>Carbon avoided</strong><p>{MEDICINES_EMISSIONS_SHARE * 100}% of NHS emissions × regional population share × medicine waste reduction.</p><p className="source-tag">{SOURCE_TAGS.carbon}</p></div>
                    <p className="assumptions-note">{MEDICINES_ASSUMPTIONS_NOTE}</p>
                  </div>
                )}
              </div>
            </div>
            <a className="text-action fix-action" href="#decision">Continue to action plan <ArrowRight size={17} /></a>
          </div>
        </section>

        <section className={`screen decision-screen${confirming === "Approved" ? " decision-approved" : ""}${confirming === "Rejected" ? " decision-rejected" : ""}`} id="decision" aria-labelledby="decision-title">
          <div className="screen-inner decision-inner">
            <div className="section-heading">
              <p className="section-index">03 · Decision</p>
              <h2 id="decision-title">A recommendation. Your decision.</h2>
              <p className="supporting-line">Only your decision enters the log.</p>
            </div>

            <div className="decision-layout">
              <div className={`copilot${planReady ? " revealed" : ""}`}>
                <div className="copilot-top">
                  <span className="ai-mark"><Sparkles size={18} /> CareFlow AI Copilot</span>
                  <span>
                    {aiPlan?.source === "anthropic"
                      ? `Live AI recommendation · ${SOURCE_TAGS.synthetic}`
                      : aiPlan?.source === "fallback"
                        ? `Fallback recommendation · ${SOURCE_TAGS.synthetic}`
                        : `AI recommendation · ${SOURCE_TAGS.synthetic}`}
                  </span>
                </div>
                {!planReady && !generating && (
                  <div className="copilot-empty">
                    <h3>Ready when you are.</h3>
                    <p>Generate a short action plan using the selected region and the current simulation.</p>
                    <button className="ai-button" onClick={(event) => { event.currentTarget.blur(); void generatePlan(); }}>
                      Generate AI Action Plan <ArrowRight size={18} />
                    </button>
                  </div>
                )}
                {generating && (
                  <div className="thinking" role="status" aria-live="polite">
                    <span className="thinking-mark"><Sparkles size={19} /></span>
                    <div>
                      <h3>Reviewing the regional picture</h3>
                      <p>Matching the peer signal to your assumptions…</p>
                    </div>
                  </div>
                )}
                {planReady && (
                  <div className="recommendation">
                    <h3>Recommended next step</h3>
                    <ul>
                      {recommendationBullets.map((bullet, index) => (
                        <li key={`${region.id}-${index}`}>{bullet}</li>
                      ))}
                    </ul>
                    <p className="source-line">{DECISION_CAVEAT}</p>
                  </div>
                )}
              </div>

              <div className="manager-decision">
                <label htmlFor="manager-notes">Manager Notes (optional)</label>
                <textarea
                  id="manager-notes"
                  value={managerNotes}
                  onChange={(event) => setManagerNotes(event.target.value)}
                  placeholder="Add context for the audit record"
                />
                <p className="caveat">{DECISION_CAVEAT}</p>
                <div className="decision-buttons">
                  <button className="reject-button" onClick={() => recordDecision("Rejected")} disabled={!planReady}>
                    Reject Action <X size={17} />
                  </button>
                  <button className="approve-button" onClick={() => recordDecision("Approved")} disabled={!planReady}>
                    Approve &amp; Log Action <Check size={18} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className={`screen proof-screen${confirming ? ` proof-${confirming.toLowerCase()}` : ""}`} id="proof" aria-labelledby="proof-title">
          <div className="screen-inner">
            <div className="proof-heading">
              <div>
                <p className="section-index">04 · Proof</p>
                <h2 id="proof-title">Human Approval Audit Log</h2>
                <p className="supporting-line">A record of manager decisions. No recommendation is logged on its own.</p>
              </div>
              <button className="export-button" onClick={exportCsv} disabled={audit.length === 0}>
                <Download size={18} /> Export CSV
              </button>
            </div>

            {audit.length === 0 ? (
              <div className="empty-audit">
                <p>No decisions logged yet. Run a simulation above and approve or reject an action to record it here.</p>
              </div>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Region</th>
                      <th>Target Stay (days)</th>
                      <th>Medicine Waste Cut (%)</th>
                      <th>Projected Impact (Patients / £ / CO2e)</th>
                      <th>Status</th>
                      <th>Manager Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((row) => (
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

      {activeSection === "problem" && <a className="mobile-action" href="#fix">Model the opportunity <ArrowRight size={18} /></a>}
      {activeSection === "fix" && <a className="mobile-action" href="#decision">Continue to action plan <ArrowRight size={18} /></a>}
      {toast && <div className={`toast ${toastStatus.toLowerCase()}`} role="status">{toast}</div>}
      {aboutOpen && (
        <div className={`about-overlay${aboutClosing ? " is-closing" : ""}`} id="about" role="dialog" aria-modal="true" aria-labelledby="about-title">
          <div className="about-topline">
            <a className="brand about-brand" href="#problem" onClick={closeAbout}>
              <span className="brand-name">CareFlow</span>
              <span className="brand-subtitle">Regional Capacity &amp; Waste Copilot</span>
            </a>
            <button className="about-close" onClick={closeAbout} aria-label="Close About">
              Close <X size={18} />
            </button>
          </div>
          <div className="about-content">
            <section className="about-hero">
              <div>
                <p className="section-index">About CareFlow</p>
                <h1 id="about-title">Beds are blocked, patients wait, and money and medicines are wasted.</h1>
                <p>CareFlow shows a regional health manager where capacity is being lost, what fixing it is worth, and logs only the decisions a human approves.</p>
                <button className="about-open-dashboard" onClick={() => { closeAbout(); window.setTimeout(() => document.getElementById("problem")?.scrollIntoView({ behavior: "smooth" }), 250); }}>Open the dashboard <ArrowRight size={18} /></button>
              </div>
              <div className="about-preview">
                <span>{region.name} · {region.id}</span>
                <strong>{formatNumber(region.wastedBedDaysPerYear)}</strong>
                <p>bed-days wasted each year</p>
                <div className="preview-bars" aria-hidden="true">
                  <i /><i /><i /><i /><i />
                </div>
              </div>
            </section>

            <section className="about-outcome">
              <h2>The outcome</h2>
              <div className="about-three">
                <article><span>01</span><h3>See the waste</h3><p>Find which region loses the most bed-days and which peer does it better.</p></article>
                <article><span>02</span><h3>Test the fix</h3><p>Move two sliders to see extra patients treated, money saved and carbon avoided.</p></article>
                <article><span>03</span><h3>Decide with proof</h3><p>AI suggests. You approve or reject. Every choice can be exported from the audit log.</p></article>
              </div>
            </section>

            <section className="about-steps">
              <h2>How it works</h2>
              <ol>
                <li><span>01</span><div><h3>Problem</h3><p>Compare bed-day waste with a stronger peer.</p></div></li>
                <li><span>02</span><div><h3>Fix</h3><p>Test stay and medicine-waste changes.</p></div></li>
                <li><span>03</span><div><h3>Decision</h3><p>Review a suggested action, then choose.</p></div></li>
                <li><span>04</span><div><h3>Proof</h3><p>Keep an exportable record of your decision.</p></div></li>
              </ol>
            </section>

            <section className="about-sources">
              <h2>Where the numbers come from</h2>
              <p>Patients: Synthetic (10Alytics) · Money: Public NHS/York · Carbon: Greener NHS</p>
              <p>Patterns show correlation, not proof. Nothing is logged until a human approves. Figures are loaded from the 10Alytics synthetic dataset and public NHS estimates.</p>
            </section>
            <footer className="about-footer">CareFlow · Prototype</footer>
          </div>
        </div>
      )}
    </>
  );
}
