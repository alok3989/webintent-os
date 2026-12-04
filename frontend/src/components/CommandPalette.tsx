import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Command,
  Download,
  Loader2,
  Lock,
  Maximize2,
  Play,
  RotateCcw,
  ScrollText,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { executeIntent } from "../lib/api";
import type {
  ExecutedStepResult,
  IntentExecutionResult,
  Payment,
  WorkflowPlan,
  WorkflowUiEffect,
} from "../lib/api";
import { useAppStore } from "../store/useAppStore";
import type { Role, StatusFilter } from "../store/useAppStore";

const PRESET_QUERIES = [
  "Find why payment PAY-4821 failed and issue a refund if under ₹5,000",
  "Refund payment PAY-4825",
  "Show all failed payments and export a CSV report",
];

type LiveStepStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "BLOCKED"
  | "ROLLED_BACK";

const VALID_STATUS_FILTERS = new Set<StatusFilter>([
  "ALL",
  "FAILED",
  "CAPTURED",
  "REFUNDED",
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

function sanitizeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIXES.has(raw.charAt(0)) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function sanitizeCsvContent(csvText: string): string {
  return csvText
    .split(/\r?\n/)
    .map((line) => {
      if (!line) return line;
      const cells: string[] = [];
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
          cells.push(sanitizeCsvCell(current));
          current = "";
        } else {
          current += ch;
        }
      }
      cells.push(sanitizeCsvCell(current));
      return cells.join(",");
    })
    .join("\n");
}

function buildCsvFromPayments(payments: Payment[]): string {
  const header = [
    "id",
    "order_id",
    "customer_name",
    "amount",
    "status",
    "gateway_error_code",
    "created_at",
  ].join(",");
  const rows = payments.map((p) =>
    [
      sanitizeCsvCell(p.id),
      sanitizeCsvCell(p.order_id),
      sanitizeCsvCell(p.customer_name),
      sanitizeCsvCell(String(p.amount)),
      sanitizeCsvCell(p.status),
      sanitizeCsvCell(p.gateway_error_code ?? ""),
      sanitizeCsvCell(p.created_at),
    ].join(",")
  );
  return [header, ...rows].join("\n");
}

function triggerCsvDownload(csvContent: string, filename: string): void {
  const safeContent = sanitizeCsvContent(csvContent);
  const blob = new Blob([safeContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function applyUiEffect(uiEffect: WorkflowUiEffect | undefined): void {
  if (!uiEffect) return;
  const store = useAppStore.getState();

  if (uiEffect.route === "/audit") {
    store.setActiveTab("audit");
  } else if (uiEffect.route === "/payments") {
    store.setActiveTab("payments");
  }

  if (uiEffect.filter && typeof uiEffect.filter === "object") {
    const rawStatus = uiEffect.filter.status?.toUpperCase() as
      | StatusFilter
      | undefined;
    if (rawStatus && VALID_STATUS_FILTERS.has(rawStatus)) {
      store.setStatusFilter(rawStatus);
      if (uiEffect.filter.search === undefined) {
        store.setSearchQuery("");
      }
    } else if (uiEffect.filter.search !== undefined) {
      store.setStatusFilter("ALL");
    }

    if (uiEffect.filter.search !== undefined) {
      store.setSearchQuery(uiEffect.filter.search ?? "");
    }
  }

  if ("highlight_id" in uiEffect) {
    store.setHighlightedPaymentId(uiEffect.highlight_id ?? null);
  }

  if ("open_drawer" in uiEffect) {
    const drawerTarget = uiEffect.open_drawer;
    if (!drawerTarget) {
      store.setDrawerPaymentId(null);
    } else if (drawerTarget.startsWith("logs:")) {
      store.setDrawerPaymentId(drawerTarget.slice(5));
    } else if (drawerTarget.startsWith("PAY-")) {
      store.setDrawerPaymentId(drawerTarget);
    }
  }
}

export function CommandPalette() {
  const isPaletteOpen = useAppStore((s) => s.isPaletteOpen);
  const role = useAppStore((s) => s.role);
  const simulateFailure = useAppStore((s) => s.simulateFailure);
  const intentQuery = useAppStore((s) => s.intentQuery);
  const plan = useAppStore((s) => s.compiledPlan);
  const isPlanning = useAppStore((s) => s.isPlanning);
  const planError = useAppStore((s) => s.planError);

  const setIsPaletteOpen = useAppStore((s) => s.setIsPaletteOpen);
  const setRole = useAppStore((s) => s.setRole);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setDrawerPaymentId = useAppStore((s) => s.setDrawerPaymentId);
  const setIntentQuery = useAppStore((s) => s.setIntentQuery);
  const compileIntentPlan = useAppStore((s) => s.compileIntentPlan);
  const clearIntentPlan = useAppStore((s) => s.clearIntentPlan);
  const fetchPayments = useAppStore((s) => s.fetchPayments);
  const fetchAuditLogs = useAppStore((s) => s.fetchAuditLogs);

  const [isDocked, setIsDocked] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [stepStatuses, setStepStatuses] = useState<
    Record<string, LiveStepStatus>
  >({});
  const [executionResult, setExecutionResult] =
    useState<IntentExecutionResult | null>(null);
  const [exportedCsv, setExportedCsv] = useState<{
    filename: string;
    content: string;
    rowCount: number;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const runCounterRef = useRef(0);

  useEffect(() => {
    if (isPaletteOpen) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isPaletteOpen]);

  useEffect(() => {
    if (!isPaletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPaletteOpen, setIsPaletteOpen]);

  const handleClear = useCallback(() => {
    runCounterRef.current += 1;
    clearIntentPlan();
    setExecError(null);
    setExecutionResult(null);
    setStepStatuses({});
    setExportedCsv(null);
    setIsExecuting(false);
    setIsDocked(false);
  }, [clearIntentPlan]);

  const handleCompilePlan = useCallback(
    async (inputQuery: string) => {
      runCounterRef.current += 1;
      setExecError(null);
      setExecutionResult(null);
      setExportedCsv(null);
      setStepStatuses({});

      const compiled = await compileIntentPlan(inputQuery);
      if (compiled) {
        const initialStatuses: Record<string, LiveStepStatus> = {};
        for (const step of compiled.steps) {
          initialStatuses[step.step_id] = "PENDING";
        }
        setStepStatuses(initialStatuses);
      }
    },
    [compileIntentPlan]
  );

  const runExecution = useCallback(
    async (
      targetPlan: WorkflowPlan,
      targetRole: Role,
      targetSimulateFailure: boolean
    ) => {
      const runId = ++runCounterRef.current;

      setIsPaletteOpen(false);
      setIsDocked(true);
      setIsExecuting(true);
      setExecError(null);
      setExecutionResult(null);
      setExportedCsv(null);

      const initialStatuses: Record<string, LiveStepStatus> = {};
      for (const step of targetPlan.steps) {
        initialStatuses[step.step_id] = "PENDING";
      }
      setStepStatuses(initialStatuses);

      try {
        const result = await executeIntent(
          targetPlan,
          targetRole,
          targetSimulateFailure
        );

        if (runCounterRef.current !== runId) return;

        for (const stepResult of result.steps) {
          if (runCounterRef.current !== runId) return;

          setStepStatuses((prev) => ({
            ...prev,
            [stepResult.step_id]: "RUNNING",
          }));

          await sleep(450);

          if (runCounterRef.current !== runId) return;

          setStepStatuses((prev) => ({
            ...prev,
            [stepResult.step_id]: stepResult.status,
          }));

          applyUiEffect(stepResult.ui_effect);

          if (
            stepResult.action === "export_report" &&
            stepResult.status === "SUCCESS"
          ) {
            const output = stepResult.output ?? {};
            const filename =
              typeof output.filename === "string"
                ? output.filename
                : "webintent_payments_report.csv";
            let csvContent =
              typeof output.csv_content === "string" ? output.csv_content : "";
            let rowCount =
              typeof output.row_count === "number" ? output.row_count : 0;

            if (!csvContent) {
              const currentState = useAppStore.getState();
              const statusFilter =
                stepResult.ui_effect?.filter?.status?.toUpperCase();
              const matching = statusFilter
                ? currentState.payments.filter((p) => p.status === statusFilter)
                : currentState.payments;
              csvContent = buildCsvFromPayments(matching);
              rowCount = matching.length;
            }

            triggerCsvDownload(csvContent, filename);
            setExportedCsv({ filename, content: csvContent, rowCount });
          }
        }

        if (runCounterRef.current !== runId) return;
        setExecutionResult(result);
        await Promise.all([fetchPayments(), fetchAuditLogs()]);
      } catch (err) {
        if (runCounterRef.current !== runId) return;
        setExecError(
          err instanceof Error ? err.message : "Intent execution failed"
        );
      } finally {
        if (runCounterRef.current === runId) {
          setIsExecuting(false);
        }
      }
    },
    [fetchAuditLogs, fetchPayments, setIsPaletteOpen]
  );

  const handleSwitchToAdminAndRetry = () => {
    if (!plan) return;
    setRole("Admin");
    void runExecution(plan, "Admin", useAppStore.getState().simulateFailure);
  };

  const handleViewAuditTrail = () => {
    setDrawerPaymentId(null);
    setActiveTab("audit");
  };

  const renderStepIcon = (status: LiveStepStatus) => {
    if (status === "RUNNING") {
      return <Loader2 className="h-4 w-4 animate-spin text-zinc-900" />;
    }
    if (status === "SUCCESS") {
      return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
    }
    if (status === "BLOCKED") {
      return <ShieldAlert className="h-4 w-4 text-rose-600" />;
    }
    if (status === "ROLLED_BACK") {
      return <Undo2 className="h-4 w-4 text-amber-600" />;
    }
    return <Circle className="h-4 w-4 text-zinc-300" />;
  };

  const executedStepMap = new Map<string, ExecutedStepResult>();
  if (executionResult) {
    for (const s of executionResult.steps) {
      executedStepMap.set(s.step_id, s);
    }
  }

  return (
    <>
      {/* Stage 1 Modal: Command Palette */}
      {isPaletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-20">
          <div
            className="fixed inset-0 bg-zinc-950/25 transition-opacity"
            onClick={() => setIsPaletteOpen(false)}
            aria-hidden="true"
          />

          <div
            role="dialog"
            aria-label="WebIntentOS Command Palette"
            className="relative z-10 w-full max-w-2xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl"
          >
            {/* Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleCompilePlan(intentQuery);
              }}
              className="flex items-center gap-3 border-b border-zinc-200/80 px-4 py-3.5"
            >
              <Command className="h-4 w-4 shrink-0 text-zinc-400" />
              <input
                ref={inputRef}
                type="text"
                value={intentQuery}
                onChange={(e) => setIntentQuery(e.target.value)}
                placeholder="Describe an operational workflow (e.g. Find why PAY-4821 failed...)"
                aria-label="Intent query"
                className="w-full bg-transparent text-sm text-zinc-900 placeholder-zinc-400 outline-none"
              />
              {isPlanning ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-700" />
              ) : (
                <button
                  type="submit"
                  disabled={!intentQuery.trim()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-40"
                >
                  <span>Plan</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsPaletteOpen(false)}
                aria-label="Close command palette"
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </form>

            {/* Preset Chips */}
            <div className="border-b border-zinc-200/80 bg-[#F8F9FA] px-4 py-3">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <Sparkles className="h-3 w-3 text-zinc-500" />
                Demo Presets
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_QUERIES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void handleCompilePlan(preset)}
                    className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-left text-xs font-medium text-zinc-700 shadow-[0_1px_1px_rgba(0,0,0,0.03)] transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Body: Error or Compiled Workflow DAG */}
            <div className="max-h-[60vh] overflow-y-auto p-4">
              {planError && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{planError}</span>
                </div>
              )}

              {isPlanning && !plan && (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-500">
                  <Loader2 className="h-4 w-4 animate-spin text-zinc-700" />
                  <span>Compiling Workflow DAG...</span>
                </div>
              )}

              {!plan && !planError && !isPlanning && (
                <div className="py-8 text-center text-xs text-zinc-500">
                  Type an intent or select a preset above to compile an inspectable Workflow DAG.
                </div>
              )}

              {plan && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-zinc-200/80 bg-[#F8F9FA] p-3.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-medium text-zinc-500">
                          {plan.intent_id}
                        </span>
                        <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700">
                          {plan.steps.length} steps
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium text-zinc-900">
                        {plan.summary}
                      </p>
                    </div>
                    <span className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] text-zinc-600">
                      Role: <strong className="text-zinc-900">{role}</strong>
                    </span>
                  </div>

                  {/* Vertical DAG Step List */}
                  <ol className="relative ml-2.5 space-y-3 border-l border-zinc-200 pl-5">
                    {plan.steps.map((step) => (
                      <li key={step.step_id} className="relative">
                        <span className="absolute -left-[25px] top-3 h-2.5 w-2.5 rounded-full bg-zinc-900 ring-4 ring-white" />
                        <div className="rounded-xl border border-zinc-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-zinc-800">
                                {step.step_id}
                              </span>
                              <span className="text-xs font-semibold text-zinc-900">
                                {step.label}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="rounded border border-zinc-200 bg-[#F8F9FA] px-2 py-0.5 font-mono text-xs text-zinc-700">
                                {step.action}
                              </span>
                              {step.requires_permission && (
                                <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800">
                                  <Lock className="h-3 w-3" />
                                  {step.requires_permission}
                                </span>
                              )}
                            </div>
                          </div>

                          {Object.keys(step.params).length > 0 && (
                            <div className="mt-2 rounded-lg border border-zinc-200/80 bg-[#F8F9FA] px-2.5 py-1.5 font-mono text-xs text-zinc-600">
                              {JSON.stringify(step.params)}
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>

                  {/* Plan Actions */}
                  <div className="flex items-center justify-between border-t border-zinc-200/80 pt-3">
                    <button
                      type="button"
                      onClick={handleClear}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void runExecution(plan, role, simulateFailure)
                      }
                      className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-zinc-800"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Execute Workflow
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stage 2 Floating Bottom-Right Docked Execution Stepper */}
      {isDocked && plan && !isPaletteOpen && (
        <section
          aria-label="Live Intent Execution Tracker"
          className="fixed bottom-5 right-5 z-[60] flex w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
        >
          {/* Tracker Header */}
          <div className="flex items-center justify-between border-b border-zinc-200/80 px-4 py-3">
            <div className="flex items-center gap-2">
              {isExecuting ? (
                <Loader2 className="h-4 w-4 animate-spin text-zinc-900" />
              ) : executionResult?.status === "SUCCESS" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : executionResult?.status === "BLOCKED" ? (
                <ShieldAlert className="h-4 w-4 text-rose-600" />
              ) : executionResult?.status === "ROLLED_BACK" ? (
                <Undo2 className="h-4 w-4 text-amber-600" />
              ) : (
                <Command className="h-4 w-4 text-zinc-700" />
              )}
              <span className="text-xs font-semibold text-zinc-900">
                {isExecuting
                  ? "Executing Workflow..."
                  : executionResult
                    ? `Workflow ${executionResult.status}`
                    : "Execution Tracker"}
              </span>
              <span className="rounded border border-zinc-200 bg-[#F8F9FA] px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                {executionResult?.role ?? role}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsDocked(false);
                  setIsPaletteOpen(true);
                }}
                title="Expand Command Palette"
                aria-label="Expand Command Palette"
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsDocked(false)}
                title="Dismiss Tracker"
                aria-label="Dismiss Tracker"
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Tracker Body */}
          <div className="max-h-[62vh] space-y-3.5 overflow-y-auto p-4">
            <p
              className="truncate text-xs font-medium text-zinc-600"
              title={plan.raw_query}
            >
              “{plan.raw_query}”
            </p>

            {/* Vertical Stepper Timeline */}
            <ol className="relative ml-2 space-y-2.5 border-l border-zinc-200 pl-4">
              {plan.steps.map((step) => {
                const liveStatus: LiveStepStatus =
                  stepStatuses[step.step_id] ?? "PENDING";
                const executedStep = executedStepMap.get(step.step_id);

                return (
                  <li key={step.step_id} className="relative">
                    <span className="absolute -left-[25px] top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-white ring-2 ring-white">
                      {renderStepIcon(liveStatus)}
                    </span>

                    <div
                      className={`rounded-xl border px-3 py-2 text-xs transition ${
                        liveStatus === "RUNNING"
                          ? "border-zinc-900 bg-[#F8F9FA]"
                          : liveStatus === "BLOCKED"
                            ? "border-rose-200 bg-rose-50/70"
                            : liveStatus === "ROLLED_BACK"
                              ? "border-amber-200 bg-amber-50/70"
                              : liveStatus === "SUCCESS"
                                ? "border-emerald-200/80 bg-emerald-50/40"
                                : "border-zinc-200/80 bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-zinc-900">
                          {step.label}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] font-semibold ${
                            liveStatus === "SUCCESS"
                              ? "text-emerald-700"
                              : liveStatus === "BLOCKED"
                                ? "text-rose-700"
                                : liveStatus === "ROLLED_BACK"
                                  ? "text-amber-700"
                                  : liveStatus === "RUNNING"
                                    ? "text-zinc-900"
                                    : "text-zinc-400"
                          }`}
                        >
                          {liveStatus}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                        {step.step_id} · {step.action}
                      </div>
                      {executedStep?.error &&
                        (liveStatus === "BLOCKED" ||
                          liveStatus === "ROLLED_BACK") && (
                          <p className="mt-1 text-[11px] leading-snug text-zinc-700">
                            {executedStep.error}
                          </p>
                        )}
                    </div>
                  </li>
                );
              })}
            </ol>

            {execError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                {execError}
              </div>
            )}

            {/* CSV Export Confirmation */}
            {exportedCsv && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
                <span>
                  Exported <strong>{exportedCsv.rowCount}</strong> rows to{" "}
                  <code className="font-mono">{exportedCsv.filename}</code>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    triggerCsvDownload(exportedCsv.content, exportedCsv.filename)
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/60"
                >
                  <Download className="h-3 w-3" />
                  CSV
                </button>
              </div>
            )}

            {/* Policy Guardrail Recovery Callout */}
            {executionResult?.status === "BLOCKED" && (
              <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-rose-900">
                        Policy Guardrail Triggered
                      </span>
                      {executionResult.blocked_reason?.code && (
                        <span className="rounded border border-rose-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
                          {executionResult.blocked_reason.code}
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-rose-800">
                      {executionResult.blocked_reason?.reason ??
                        "Action blocked by RBAC policy."}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSwitchToAdminAndRetry}
                  disabled={isExecuting}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Switch to Admin &amp; Retry
                </button>
              </div>
            )}

            {/* Failure Rollback Callout */}
            {executionResult?.status === "ROLLED_BACK" && (
              <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
                <div className="flex items-start gap-2">
                  <Undo2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-amber-950">
                      Gateway Timeout Caught — State Rolled Back
                    </div>
                    <p className="text-xs leading-relaxed text-amber-900">
                      Simulated 503 Gateway Timeout failed after retry. Payment status was cleanly restored and logged to the Audit Trail.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleViewAuditTrail}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-950 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-amber-100/50"
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  View Audit Trail
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
