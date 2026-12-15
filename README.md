# JobPilot AI

JobPilot AI is a personal, AI-powered job discovery and application assistant designed to streamline the remote job hunt. It discovers relevant remote job listings, evaluates them against your professional profile, prepares tailored application materials, and assists with pre-filling application forms.

> [!IMPORTANT]
> **Human-in-the-Loop Principle**: You remain in total control of every single application. The MVP will **NEVER** automatically submit applications on your behalf.

---

## 🛠 Technology Stack

- **Framework**: [Next.js](https://nextjs.org/) (App Router, Turbopack)
- **Language**: [TypeScript](https://www.typescriptlang.org/) (Strict mode)
- **Styling**: [Tailwind CSS](https://tailwindcss.com/)
- **Database**: [SQLite](https://sqlite.org/) (Zero-config, local storage)
- **ORM**: [Prisma ORM](https://www.prisma.io/)
- **AI Intelligence**: [Google Gemini API](https://ai.google.dev/)
- **Browser Automation**: [Playwright](https://playwright.dev/) (For controlled assisted pre-filling)
- **Notifications & Alerts**: [Telegram Bot API](https://core.telegram.org/bots/api)

---

## 📁 Project Architecture & Folder Structure

```
JobPilot-Ai/
├── app/                  # Next.js App Router pages, layouts, and API route handlers
├── components/           # Reusable UI components (presentation & user interaction)
├── docs/                 # Setup and operational guides (e.g., Windows Task Scheduler)
├── hooks/                # Custom React hooks for client state & lifecycle management
├── lib/                  # Shared utilities, Prisma client, and helper libraries
├── prisma/               # SQLite database schema definition and migration history
├── public/               # Static assets
├── scripts/              # Standalone automation runner, PowerShell schedulers, and test suites
├── services/             # Decoupled server-side business logic
│                         # (discovery, evaluation, selection, cvGeneration, coverLetter,
│                         #  screeningAnswers, notifications, automation, browserAutomation, ai)
├── types/                # Domain models, API contracts, and TypeScript declarations
├── .env.example          # Template for required environment variables
├── next.config.ts        # Next.js configuration
├── package.json          # Dependency manifest and npm scripts
├── tsconfig.json         # TypeScript configuration with `@/*` path mapping
└── README.md             # Project documentation
```

---

## 📋 Development Conventions

1. **Incremental Building**: Develop features step-by-step with verified milestones rather than all at once.
2. **Modular Architecture**: Build reusable components and clean separation of concerns.
3. **Decoupled Business Logic**: Keep business and domain logic inside the `services/` layer, strictly outside of React components.
4. **End-to-End TypeScript**: Strict typing across the codebase—no `any` types.
5. **Real Functionality Only**: Prioritize actual, working functionality over visual demonstrations. No fake buttons, placeholder UI, or mocked backend operations.
6. **Lean Dependencies**: Maintain a minimal dependency footprint, vetting every addition.
7. **Security & Secret Isolation**: Never expose API keys (Gemini, Telegram, etc.) or credentials in client-side code; all secrets must stay on the server.
8. **Verification & Testing**: Test every implementation thoroughly before moving to subsequent features.

---

## 🚀 Getting Started

### Prerequisites

- Node.js 18.18+ or 20+ (tested on Node v24+)
- npm 9+

### Installation

1. Clone or open the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Set up the local environment file (`.env`) using `.env.example` as a template:
   ```bash
   cp .env.example .env
   ```
   Configure `DATABASE_URL` (`"file:./dev.db"`), `GEMINI_API_KEY`, and optionally `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.

### Running the Application

To run the Next.js development server:

```bash
npm run dev
```

The application will be accessible at:
[http://localhost:3000](http://localhost:3000)

### Main Navigation & Dashboard Routes

| Route | View | Description |
|---|---|---|
| `/` | **Overview** | Executive pipeline analytics, recent job discoveries, pending reviews, and automation telemetry |
| `/jobs` | **Find Jobs** | Ingested job postings, manual LinkedIn/URL addition, search filters, and AI evaluation breakdowns |
| `/applications` | **Applications** | Application review queue and status lifecycle (`PENDING_REVIEW`, `APPROVED`, `READY_TO_SUBMIT`, `APPLIED`, etc.) |
| `/applications/[id]` | **Application Detail** | Tailored CV/cover letter preview & download, screening answers, activity log, and Playwright Open & Pre-fill |
| `/profile` | **My Profile** | Verified candidate source of truth with 10 sections and CV document management |
| `/documents` | **Documents** | Source CV uploads and tailored versioned application materials |
| `/automation` | **Automation** | Scheduler enable/disable toggle, pipeline metrics, manual run trigger, live logs, and run history |
| `/automation/runs/[id]` | **Run Details** | Per-run inspection of discovery, evaluation, selection, preparation counts, and errors |
| `/settings` | **Settings** | Database connection health, Telegram Bot API test, environment configuration, and service status |

---

## 🔍 Phase 4: Job Discovery Engine

JobPilot AI features a decoupled, multi-source job discovery engine:

- **Permitted Sources**:
  - **Jobicy** (Official API v2): Remote international engineering & data roles with structured salary brackets.
  - **We Work Remotely** (Public RSS 2.0): Remote AI & software engineering roles globally.
  - **Remotive** (Official Public API): 100% remote global engineering & tech roles.
- **LinkedIn & Manual Ingestion**:
  - Direct paste of LinkedIn and external career URLs & descriptions.
  - Canonical URL normalization (stripping tracking tokens like `trackingId`, `refId`, `utm_*`).
  - Automatic external ID extraction (e.g. LinkedIn job ID `4028372819`).
  - Incomplete listings without descriptions are saved and flagged as `NEEDS_REVIEW`.
  - Zero scraping, zero automated logins, strictly compliant with terms.
- **4-Tier Deduplication**:
  1. Exact canonical URL matching.
  2. Source external ID matching.
  3. Canonical cross-source fingerprinting (`company::title::arrangement`).
  4. Previously rejected / expired opportunity guard.

---

## 🧠 Phase 5: AI Intelligence & Evaluation Engine

- **Official Google GenAI SDK (`@google/genai`)**:
  - Server-side Gemini API integration (`gemini-2.5-flash`).
  - Native structured JSON mode with runtime **Zod schema validation**.
- **AI Provider Abstraction (`AIProvider`)**:
  - Easily plug in alternative providers (e.g., local **Ollama** via `llama3.2`).
  - Automatic fallback hierarchy and offline deterministic mock provider.
- **Strict Candidate Profile Grounding & Anti-Hallucination Contract**:
  - Never invents qualifications, degrees, skills, employment dates, or authorization.
  - Missing facts are explicitly flagged with `requiresManualConfirmation: true`.
- **Job Evaluation Engine**:
  - **5 Configurable Dimensions**: Skills match (30%), Role relevance (25%), Seniority fit (15%), Location & Nigeria eligibility (20%), Job freshness (10%).
  - **3-Tier Eligibility Classification**: `ELIGIBLE`, `UNCLEAR` (flagged for review, cannot be `STRONG_MATCH`), `INELIGIBLE` (strictly `NOT_RECOMMENDED`, blocked from application preparation).
  - **Deterministic Scoring**: Gemini handles semantic understanding; deterministic code handles mathematical score aggregation and freshness calculations.
- **Opportunity Ranking & Selection System**:
  - Ranks evaluated opportunities based on match score, application deadline urgency, and listing freshness.
  - Selects a configurable maximum (default: **3**) of qualified opportunities per run without mandatory quota.
  - Pipeline protection: applications in `PENDING_REVIEW` or `APPROVED` are **never overwritten or duplicated**.

---

## 📄 Phase 6: Application Preparation & Review Workflow

- **Tailored CV Generation (`services/cvGeneration`)**:
  - Uses Gemini grounded strictly in the verified candidate profile, uploaded source CV, job description, and evaluation to prioritize relevant skills/projects and adapt summaries without fabricating experience or metrics.
  - Renders clean ATS-friendly PDFs via `pdfkit` (`TAILORED_RESUME`), preserving version history in `storage/generated_documents/` without ever overwriting the original CV.
  - Supports previewing, editing, regenerating, and downloading PDFs, while flagging missing facts for manual confirmation.
- **Tailored Cover Letter Generation (`services/coverLetter`)**:
  - Generates job-specific cover letters (`COVER_LETTER`) grounded in genuine candidate experience and projects, with PDF export, editing, regeneration, and versioned local storage.
- **AI Screening Question Assistance (`services/screeningAnswers`)**:
  - Drafts responses (`APPLICATION_ANSWERS`) using only verified profile data and saved `StandardAnswer` records.
  - Never invents salary expectations, legal work authorization, or availability; flags uncertain questions for confirmation and clearly distinguishes `VERIFIED_STANDARD` vs AI-drafted answers with per-item edit, copy, regenerate, and mark-verified actions.
- **Human-in-the-Loop Application Review (`/applications/[id]`)**:
  - Combines job details, match score & eligibility breakdown, tailored CV, cover letter, screening answers, and audit trail (`ActivityLog`).
  - Enforces explicit status transitions (`PENDING_REVIEW`, `APPROVED`, `READY_TO_SUBMIT`, `APPLIED`, `REJECTED`, `ARCHIVED`) that persist across scheduled runs and restarts. Zero automatic submission.

---

## 🔔 Phase 7: Telegram Notifications

- **Server-Side Bot Integration (`services/notifications`)**:
  - Uses `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` kept strictly server-side in `.env`.
  - Supports notification types: `RUN_COMPLETED`, `RUN_FAILED`, `NO_SUITABLE_JOBS`, `APPLICATIONS_AWAITING_REVIEW`, `UPCOMING_DEADLINES`, and `CONNECTION_TEST`.
  - Stores delivery attempts in `NotificationLog` with deduplication and run identifiers.
  - Includes Telegram status & live connection testing in `/settings` (`/api/notifications/telegram/test`). Notifications-only in MVP — all reviews and edits stay in the dashboard.

---

## ⏰ Phase 8: Scheduling, Background Automation & Telemetry

- **Standalone Automation Runner (`services/automation/pipelineRunner.ts`)**:
  - Orchestrates the full pipeline independently of the Next.js server: concurrency lock acquisition → interrupted-run recovery → discovery → normalization & deduplication → AI evaluation → ranking & selection (up to 3) → CV/cover letter/screening prep → `PENDING_REVIEW` queueing (preserving existing pending apps) → Telegram notifications → completion stats.
  - Run manually via:
    ```bash
    npm run automation:run
    ```
- **Windows Task Scheduler Integration (`scripts/windows/`)**:
  - Configured for **3 daily runs in West Africa Time (WAT / UTC+1)**: **9:00 AM**, **3:00 PM**, and **9:00 PM** (`register-task-scheduler.ps1` / `run-scheduled-automation.ps1`).
  - Overlap protection via Task Scheduler (`IgnoreNew`) + lockfile (`storage/locks/automation-runner.lock`) + SQLite active-run check, missed-task catch-up (`-StartWhenAvailable`), and file logging under `storage/logs/scheduler/`.
  - Register or update the Windows scheduled task:
    ```powershell
    npm run automation:schedule:register
    ```
  - Full configuration & verification details: [`docs/WINDOWS_TASK_SCHEDULER_SETUP.md`](docs/WINDOWS_TASK_SCHEDULER_SETUP.md). *(Note: the PC must be powered on and connected to the internet for scheduled tasks to run.)*
- **Automation Dashboard & Run History (`/automation`, `/automation/runs/[id]`)**:
  - Displays live DB-backed enable/disable controls, next scheduled run, last successful/failed run, aggregate counters, manual execution trigger (protected by the same lock), logs, and per-run inspection.

---

## 🌐 Phase 9: Playwright Browser Automation (Assisted Pre-fill)

- **Explicit User-Triggered Execution (`services/browserAutomation`)**:
  - Completely separated from background schedules — launches only when you explicitly click **Open & Pre-fill** on an application detail page (`/applications/[id]` → `/api/applications/[id]/prefill`).
- **Modular Platform Adapters (`services/browserAutomation/adapters/`)**:
  - **`GreenhouseAdapter`** (`boards.greenhouse.io` / `greenhouse.io`)
  - **`LeverAdapter`** (`jobs.lever.co` / `lever.co`)
  - **`AshbyAdapter`** (`jobs.ashbyhq.com` / `ashbyhq.com`)
- **Pre-fill Capabilities & Strict Safety Guards**:
  - Pre-fills verified profile identity/contact fields, URLs (`LinkedIn`, `Portfolio`/`GitHub`), tailored cover letter/work history where supported, and uploads the prepared tailored CV PDF.
  - Reports 4 structured buckets to the dashboard: **Filled Fields**, **Document Upload Status**, **Fields Requiring Attention** (sensitive/EEO/salary/authorization/unknown fields left blank), and **Unsupported Widgets** (e.g., Select2, Ashby React comboboxes/radiogroups).
  - **Hard Safety Guarantees**: Never clicks Submit, never bypasses CAPTCHAs or access restrictions, blocks automated LinkedIn login, uses ephemeral incognito Playwright sessions, and leaves the browser open for final human review and submission.

---

### Verification, Linting & Production Build

Run standalone service test suites (example):

```bash
.\node_modules\.bin\tsx.cmd -r ./scripts/test-bootstrap.js scripts/test-lever-ashby-adapters.ts
```

Run ESLint:

```bash
npm run lint
```

Verify TypeScript types and build production assets:

```bash
npm run build
```

Run the production server:

```bash
npm start
```
