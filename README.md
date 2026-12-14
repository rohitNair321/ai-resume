# PrepAI Studio

**AI-powered interview & career preparation studio** built with **Angular 19**, **ASP.NET Core 8**, and **PostgreSQL (Supabase)**.

Upload a resume and target job description to run a real-time 5-stage analysis pipeline, test your readiness in a timed anti-copy assessment, practice with a strict AI interviewer or an in-browser JS/TS coding arena, tailor your resume bullets & cover letters, and build ATS-clean PDF/DOCX resumes.

---

## Key Features (Sprint 1)

- **Core Analysis & Live 5-Stage SSE Pipeline (`/home` → `/analysis/:id`)**
  - Streams progress live over Server-Sent Events: **Parse Resume → Score Role Fit → Craft Assessment → Analyze Skill Gaps → Prepare Report**.
  - Extracts skills and seniority from PDF resumes natively (`PdfPig`), calculates role fit & readiness scores, flags missing skills, and provides an expandable multi-parser **ATS Breakdown** (Generic, Naukri, Workday, Greenhouse).
  - Supports instant **Guest Preview** (`/analysis/local`) as well as persisted **Chat History** for signed-in users.
- **Focused Assessment (Timed, Anti-Copy Modal)**
  - Resume-grounded mixed-format quiz (`Single Choice`, `Multi-Select`, `Written`) with **CSPRNG Fisher–Yates option shuffling** so correct answers are never biased to Option 1.
  - Per-question countdown timers (`45s–90s`), copy/selection lock, tab-switch tracking, batch end-of-session grading, a **Two-Column Split Scorecard**, and saved attempt history.
- **Resume Tailoring & Cover Letters**
  - JD-aligned bullet rewriting with per-bullet keep/approve toggles and multi-tone/multi-language cover letters, cached client-side with Angular Signals to prevent redundant LLM calls on tab switching.
- **Mock Interview & Monaco Coding Arena (`/interview`)**
  - Practice from a **Saved Resume** or pick a **Role / Topic** preset with zero PDF upload required.
  - **4 Interview Modes:** `Technical`, `Behavioural`, `System Design`, and `Coding Arena`.
  - **Feedback Modes:** `Exam Mode` (zero-wait background evaluation, full scorecard at the end) or `Live Coach` (instant coaching with covered/missed key-point chips and targeted follow-up pushback).
  - **Strictness Toggle:** `Coach` vs. `Strict Griller` (raises the bar and drills weak answers inline).
  - **In-Browser Code Execution:** Monaco Editor + isolated Web Worker sandbox (`CodeRunnerService`) running JavaScript & TypeScript locally with a hard 3-second infinite-loop kill switch, `console.log` capture, and automated `PASS`/`FAIL` test-case badges.
- **Visual Resume Builder (`/resume/builder`)**
  - Live side-by-side editor with templates, color schemes, one-click import from analyzed resumes, and ATS-friendly **PDF (`QuestPDF`)** & **DOCX (`OpenXml`)** export.
- **Insights & Weak Questions to Revisit (`/insights`)**
  - Readiness trend analytics paired with an inline retry queue for low-scoring interview questions.
- **Security & Role-Aware Rollouts**
  - Cookie-backed sessions with token rotation, Google OAuth 2.0 + email/OTP auth, strict per-user ownership checks, atomic usage quotas, production error masking with correlation IDs, and sprint feature flags (`Admin Preview` vs. `Coming Soon`).

---

## Architecture Overview

```mermaid
flowchart LR
    A["Angular 19 SPA<br/>(Signals, Monaco, Web Worker Sandbox)"]
    B["ASP.NET Core 8 API<br/>(Controllers, SSE, EF Core 8)"]
    C["PostgreSQL<br/>(Supabase • prepai schema)"]
    D["Supabase Storage<br/>(Avatars & Files)"]
    E["OpenAI-Compatible LLM Router<br/>(Ollama / NVIDIA NIM / Groq / Gemini)"]

    A -- "REST + SSE (HttpOnly Session Cookie)" --> B
    B --> C
    B --> D
    B -- "AiService + Response Cache" --> E
```

### Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Angular 19 (Standalone Components, Signals, OnPush), TypeScript, SCSS, Monaco Editor, Web Worker JS/TS Runner |
| **Backend** | ASP.NET Core 8 (C#), Entity Framework Core 8 (Npgsql, snake_case), `PdfPig`, `QuestPDF`, `DocumentFormat.OpenXml`, xUnit |
| **Database & Storage** | PostgreSQL (Supabase, `prepai` schema), Supabase Storage (local disk fallback for offline dev) |
| **AI / LLM Layer** | Provider-agnostic `AiService` with JSON schema validation, response caching, and OpenAI-compatible routing (`Ollama`, `NVIDIA NIM`, `Groq`, `Google Gemini`) |
| **Deployment** | Render Blueprint (`render.yaml`) — Dockerized .NET 8 Web Service + Angular Static Site |

---

## Project Structure

```text
├── backend/
│   ├── Dockerfile
│   └── ResumeAnalyzer.Api/
│       ├── ResumeAnalyzer.Api/        # ASP.NET Core 8 API (Modules, Core/AiService, Data, Common)
│       └── ResumeAnalyzer.Api.Tests/  # xUnit unit tests (JSON repair, schema specs, shuffling, grading)
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf
│   └── src/app/
│       ├── auth/                      # Email/OTP & Google OAuth flows
│       ├── core/                      # Services, Signal state caches, feature flags, Web Worker runner
│       ├── features/                  # Home, Analysis Report, Mock & Coding, Resume Builder, Insights, Settings
│       └── shared/                    # Sidebar, Assessment Modal, ATS Breakdown, Tailor, Cover Letter
├── docs/
│   └── PrepAI-Sprint1-User-Manual.pdf # Beta user manual & 15-scenario QA checklist
└── render.yaml                        # One-click Render Blueprint (API + Frontend)
```

---

## Local Development Setup

### Prerequisites
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)
- [Node.js 20+](https://nodejs.org/) & npm
- PostgreSQL database (e.g., Supabase)
- An AI provider: local [Ollama](https://ollama.com/) **or** an API key for **NVIDIA NIM** (free dev tier), **Groq**, or **Google Gemini**

### 1. Backend Setup (`.NET 8 API`)
Create `backend/ResumeAnalyzer.Api/ResumeAnalyzer.Api/appsettings.Development.json` (gitignored):

```json
{
  "ConnectionStrings": {
    "Default": "Host=YOUR_DB_HOST;Port=5432;Database=postgres;Username=YOUR_USER;Password=YOUR_PASSWORD;SSL Mode=Require"
  },
  "Ai": {
    "Provider": "ollama"
  },
  "Storage": {
    "Provider": "local"
  }
}
```

Run the API (defaults to `http://localhost:3000`, Swagger available in Development at `/swagger`, health check at `/health`):

```bash
cd backend/ResumeAnalyzer.Api/ResumeAnalyzer.Api
dotnet run
```

### 2. Frontend Setup (`Angular 19`)

```bash
cd frontend
npm install
npm start
```

Open `http://localhost:4200`.

---

## Switching AI Providers

`AiService` routes all tasks (`Parser`, `Question`, `Reasoner`) through `Ai:Provider` in `appsettings.json` — no code changes required:

| Provider | `Ai__Provider` | Required Secret Env Var | Notes |
| :--- | :--- | :--- | :--- |
| **Ollama (Local)** | `ollama` | *(none)* | Free local dev (`qwen2.5-coder:7b`) |
| **NVIDIA NIM** | `nvidia` | `Ai__Nvidia__ApiKey` | Free rate-limited dev tier (~40 RPM at `build.nvidia.com`) |
| **Groq** | `groq` | `Ai__Groq__ApiKey` | Ultra-low-latency Llama 3.1 8B / 3.3 70B |
| **Google Gemini** | `gemini` | `Ai__Gemini__ApiKey` | OpenAI-compatible Gemini 2.5 Flash / Pro |

---

## Running Tests & Verification

```bash
# Backend xUnit test suite
dotnet test backend/ResumeAnalyzer.Api/ResumeAnalyzer.Api.Tests/ResumeAnalyzer.Api.Tests.csproj

# Frontend Angular template & TypeScript verification
cd frontend
npx ngc --noEmit -p tsconfig.app.json
```

---

## Deployment (Render Blueprint)

The repository includes [`render.yaml`](render.yaml) to deploy both the Dockerized `.NET 8` API (`prepai-api`) and the Angular static site (`prepai-frontend`) on Render:

1. In Render, select **New → Blueprint** and connect this repository.
2. Provide the required secrets in the Render dashboard (`ConnectionStrings__Default`, `Ai__Nvidia__ApiKey` or `Ai__Groq__ApiKey` / `Ai__Gemini__ApiKey`, `Storage__Supabase__ServiceRoleKey`, `Email__Resend__ApiKey`, and `Google__ClientId` / `Google__ClientSecret`).
3. Register `https://<your-api-domain>/auth/google/callback` in Google Cloud Console if using Google OAuth.
4. Render verifies API health automatically via `GET /health` (Swagger is disabled in Production).

---

## Roadmap

- **Sprint 1 (Current):** Core Analysis, Timed Anti-Copy Assessment, Tailor & Cover Letter (Signal-cached), Mock Interview (`Exam Mode` / `Strict Griller`), Monaco JS/TS Coding Arena, Resume Builder (PDF/DOCX), Insights & Weak Questions.
- **Sprint 2 (Next):** 4-Week Daily Prep Plan (`/prep-plan`) calibrated to resume & years of experience, guest re-upload deduplication & TTL cleanup (`P1.8`), and Settings cleanup (`P1.7`).
- **Post-Beta:** Razorpay One-Time Interview Sprint Pass checkout (`/pricing`) and DOCX resume ingestion.

---

## Beta Documentation

See [`docs/PrepAI-Sprint1-User-Manual.pdf`](docs/PrepAI-Sprint1-User-Manual.pdf) for the complete Sprint 1 walkthrough and 15-scenario QA checklist.
