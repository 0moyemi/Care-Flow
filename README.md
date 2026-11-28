# CareFlow — Regional Capacity & Waste Copilot

CareFlow is a regional health operations decision-support web application built with Next.js (App Router) and TypeScript. It helps health authority managers identify hospital bed-day waste, benchmark against stronger domestic peers, model operational and medicines-waste improvements, review an AI-assisted action plan, and record human-approved decisions in an exportable audit log.

## What CareFlow Does

1. **Regional Bed-Day Waste Radar (`01 · Problem`)**
   - Ranks the top 10 UK health system regions by estimated annual wasted bed-days (`beds_per_1000 × population_thousands × 365 × 0.85 × LOS gap fraction`).
   - Displays the selected region's live clinical vacancy rate in the always-visible header trust bar.
2. **Automated Peer Benchmark**
   - Matches each UK region against the shortest-stay UK peer (assigning the #2 peer when inspecting the #1 region) across average length of stay, 30-day readmission rate, and wasted bed-days per year.
3. **Interactive What-If Impact Simulator (`02 · Fix`)**
   - Models **Extra Patients Treated / Year**, **Estimated Money Saved / Year (£)**, and **Carbon Avoided / Year (t CO2e)** as you adjust Target Length of Stay and Medicine Waste Reduction (0–50%), with an expandable **Show Math & Assumptions** drawer.
4. **AI Operations Copilot (`03 · Decision`)**
   - Posts the exact TypeScript-calculated regional metrics and simulation outputs to `/api/copilot` (powered by Anthropic's Messages API, defaulting to `claude-haiku-5-5`).
   - Strictly forbids invented numbers, displays a mandatory correlation-not-causation caveat, and falls back deterministically if no API key is configured or the upstream API is unavailable.
5. **Human Approval Audit Log (`04 · Proof`)**
   - Nothing is logged automatically. Only explicit **Approve & Log Action** or **Reject Action** decisions (with optional manager notes) enter the audit table and can be exported to CSV.

## Data Sources & Transparency Note

- **Regional Capacity, Outcomes & Workforce — Synthetic (10Alytics):**
  Loaded server-side from `country.csv`, `date.csv`, `health_system.csv`, `fact_health_performance.csv`, and `workforce.csv`, filtered to United Kingdom (`iso3 = "GBR"`) for the latest available quarter (**2024 Q4**) and latest annual workforce survey (**2024**). This dataset is **synthetic** (simulated for the 10Alytics challenge) and must not be cited as real-world clinical evidence.
- **Medicines Spend & Carbon Estimates — External UK Public Figures:**
  Apportioned from published UK-level benchmarks by regional population share (`region_population / 68,000,000`):
  - **£300M / year** estimated UK NHS medicines waste (*Public NHS / University of York*).
  - **25M tonnes CO2e / year** UK NHS emissions, with **25%** medicines share and **2.26%** wasted medicines share (*Greener NHS*).
- **Decision Governance:**
  Observational regional patterns show correlation, not proven causation. Human clinical and operational review is required before execution.

## Local Setup

### Prerequisites
- Node.js 20+ and npm

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Create a `.env.local` file in the project root (ignored by git):
```env
ANTHROPIC_API_KEY=your_anthropic_api_key_here
# Optional — defaults to claude-haiku-5-5
ANTHROPIC_MODEL=claude-haiku-5-5
```
> If `ANTHROPIC_API_KEY` is omitted, CareFlow still runs end-to-end using its built-in deterministic fallback recommendation engine.

### 3. Start the development server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Production build check
```bash
npm run build
```

## Deploying to Vercel

1. Push the repository to GitHub (ensure `.env.local` is not tracked or committed).
2. In [Vercel](https://vercel.com/), click **Add New → Project** and import your GitHub repository.
3. Vercel will automatically detect **Next.js** and use `npm run build`. All 5 CSV files in the project root are read server-side during build/render.
4. Open **Project Settings → Environment Variables** and add:
   - `ANTHROPIC_API_KEY` — your Anthropic API key
   - `ANTHROPIC_MODEL` *(optional)* — `claude-haiku-5-5`
5. Click **Deploy** and test the **Generate AI Action Plan** flow on your live URL.
