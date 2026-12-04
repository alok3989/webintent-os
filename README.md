# WebIntentOS — Intent-Based Web Navigation (`SNH-WD-05`)

> **A FinTech Operations Console driven by an Intent Execution Engine — replacing static menu-clicking with inspectable, RBAC-governed workflow execution that programmatically mutates live application state.**

---

## Overview

Traditional operations dashboards force operators to hunt through filters, tabs, drawers, and multi-step forms to resolve a single incident. **WebIntentOS** is **not a chatbot overlay**: pressing `Cmd+K` / `Ctrl+K` compiles natural-language operator intent into a structured, inspectable **Workflow DAG**, validates every step against deterministic **RBAC & financial guardrails**, executes transactional mutations against SQLite, and replays each step's `ui_effect` directly into **Zustand** so the console filters, highlights, opens telemetry drawers, exports CSV reports, and updates ledger state in real time.

---

## Architecture

```mermaid
flowchart LR
    U["User Intent (Cmd+K)"] --> C["Intent Compiler (Gemini / Deterministic Fallback)"]
    C --> D["Workflow DAG (JSON)"]
    D --> P["RBAC Policy Middleware"]
    P --> E["Transactional Executor (Retry & Rollback)"]
    E --> UI["Zustand UI State Mutation"]
    E --> AU["Immutable Audit Trail (SQLite)"]
```

---

## Core Capabilities

- **Intent Interpretation:** Compiles natural-language FinTech ops queries via `POST /api/intent/plan` using Gemini 2.5 Flash (`google-genai`) when `GEMINI_API_KEY` is configured, with a zero-dependency deterministic fallback compiler out of the box.
- **Workflow Generation:** Produces a multi-step JSON DAG (`navigate_and_filter`, `inspect_gateway_logs`, `check_refund_policy`, `issue_refund`, `export_report`) with explicit dependencies, permission scopes, and `ui_effect` payloads for human inspection before execution.
- **RBAC Permission Validation:** Deterministic policy engine (`Viewer` read-only, `Analyst` refunds capped at ₹5,000, `Admin` unrestricted) enforced prior to each step—halting disallowed actions with structured `AMOUNT_LIMIT_EXCEEDED` / `PERMISSION_DENIED` verdicts and one-click recovery.
- **Live UI State Mutation:** Docks the Command Palette into a floating bottom-right execution tracker and replays step `ui_effect` directives sequentially into Zustand (`activeTab`, `statusFilter`, `searchQuery`, `highlightedPaymentId` with auto-scroll ring pulse, `drawerPaymentId` for the Root-Cause Drawer, and browser CSV downloads).
- **Failure Recovery & Rollback:** Built-in `"Simulate API Failure"` toggle injects an upstream `503 Gateway Timeout` during `issue_refund`, logs a retry attempt, executes a compensating rollback to restore the original payment status in SQLite, and surfaces a recovery banner.
- **Auditable Action Trail:** Every execution (`SUCCESS`, `BLOCKED`, `ROLLED_BACK`) persists an immutable `AuditLog` entry containing the operator role, raw query, compiled `plan_json`, and before/after `state_diff_json`.

---

## Quick Start (2-Command Local Setup)

> **No API key required:** The deterministic fallback compiler handles all workflows and demo presets automatically when `backend/.env` is omitted or `GEMINI_API_KEY` is unset. (See `backend/.env.example` if you want to enable optional Gemini 2.5 Flash compilation.)

### 1. Start the Backend (FastAPI + SQLite on `:8000`)

```bash
cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && uvicorn main:app --reload --port 8000
```

Tables (`payments`, `gateway_logs`, `audit_logs`) are created and seeded idempotently with 18 realistic Indian FinTech transactions on startup.

### 2. Start the Frontend (Vite + React + Zustand on `:5173`)

```bash
cd frontend && npm install && npm run dev
```

Open **http://localhost:5173** and press **`Cmd+K`** (or **`Ctrl+K`**) to launch the Intent Command Palette.

---

## 4 Demo Scenarios

Use the **Role Switcher** (`Viewer` | `Analyst` | `Admin`), **Simulate API Failure** toggle, and **Reset Demo DB** button in the console to walk through all four scenarios:

| # | Scenario | Role / Toggle | Query / Action | Expected Outcome |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **PAY-4821 Analyst Happy Path** | `Analyst` | *"Find why payment PAY-4821 failed and issue a refund if under ₹5,000"* | Compiles 4-step DAG; filters & highlights `PAY-4821`, opens Root-Cause Drawer showing 3 `UPI_PSP_TIMEOUT` logs, verifies ₹3,200 ≤ ₹5,000, and updates status to `REFUNDED` (`SUCCESS`). |
| 2 | **PAY-4825 Policy Guardrail & Recovery** | `Analyst` → `Admin` | *"Refund payment PAY-4825"* | Halts on `issue_refund` (`BLOCKED` — `AMOUNT_LIMIT_EXCEEDED`: ₹14,500 exceeds Analyst ₹5,000 limit). Clicking **Switch to Admin & Retry** elevates role and completes the refund (`SUCCESS`). |
| 3 | **Failed Payments Filter & CSV Export** | Any role | *"Show all failed payments and export a CSV report"* | Filters ledger to `status=FAILED` and triggers an immediate browser download of `webintent_payments_report.csv`. |
| 4 | **Simulated 503 & Transactional Rollback** | `Analyst` + `Simulate API Failure` ON | *"Find why payment PAY-4821 failed and issue a refund if under ₹5,000"* (after clicking **Reset Demo DB**) | Simulates a `503 Gateway Timeout`, logs a retry, rolls `PAY-4821` cleanly back to `FAILED` (`ROLLED_BACK`), and records the before/after `state_diff_json` in **Audit Trail**. |

---

## Project Structure

```text
webintent-os/
├── backend/
│   ├── engine/
│   │   ├── compiler.py      # Gemini 2.5 Flash + deterministic NL-to-DAG compiler
│   │   ├── policy.py        # RBAC + ₹5,000 Analyst guardrail validator
│   │   └── executor.py      # Transactional DAG runner, 503 rollback & AuditLog writer
│   ├── routes/
│   │   ├── ops.py           # /api/payments, /api/payments/{id}/logs, /api/audit, /api/reset
│   │   └── intent.py        # /api/intent/plan, /api/intent/execute
│   ├── database.py          # SQLite SQLAlchemy setup
│   ├── models.py            # Payment, GatewayLog, AuditLog ORM models
│   ├── seed.py              # Idempotent 18-payment seed dataset
│   ├── main.py              # FastAPI app, CORS, lifespan seeding
│   ├── .env.example         # Optional GEMINI_API_KEY configuration
│   └── requirements.txt
└── frontend/
    └── src/
        ├── components/
        │   ├── CommandPalette.tsx   # Cmd+K modal, DAG preview & docked live tracker
        │   ├── PaymentsTable.tsx    # KPI strip, filters, highlighted ledger table
        │   ├── RootCauseDrawer.tsx  # Slide-over gateway log & JSON payload timeline
        │   └── AuditTrailView.tsx   # Immutable AuditLog & state_diff_json viewer
        ├── lib/
        │   ├── api.ts               # Typed FastAPI client
        │   └── format.ts            # INR currency, timestamp & JSON helpers
        ├── store/
        │   └── useAppStore.ts       # Central Zustand state mutated by Intent Engine
        └── App.tsx
```
