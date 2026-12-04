import { useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { api } from "../lib/api";
import type { AuditLog, AuditVerifyResponse } from "../lib/api";
import { formatTimestamp, prettyJson } from "../lib/format";
import { useAppStore } from "../store/useAppStore";

const AUDIT_STATUS_STYLES: Record<AuditLog["status"], string> = {
  SUCCESS: "border-emerald-200 bg-emerald-50 text-emerald-700",
  BLOCKED: "border-rose-200 bg-rose-50 text-rose-700",
  ROLLED_BACK: "border-amber-200 bg-amber-50 text-amber-800",
};

interface DiffPill {
  key: string;
  label: string;
  tone: "emerald" | "amber" | "rose" | "neutral";
}

function extractVisualDiffs(entry: AuditLog): DiffPill[] {
  try {
    const diff = JSON.parse(entry.state_diff_json) as {
      before?: Record<string, { status?: string }>;
      after?: Record<string, { status?: string; rolled_back?: boolean }>;
      blocked_reason?: { code?: string };
    };

    const pills: DiffPill[] = [];
    const before = diff.before ?? {};
    const after = diff.after ?? {};
    const paymentIds = Array.from(
      new Set([...Object.keys(before), ...Object.keys(after)])
    );

    for (const pid of paymentIds) {
      const prevStatus = before[pid]?.status ?? "UNKNOWN";
      const nextStatus = after[pid]?.status ?? prevStatus;
      const rolledBack = Boolean(after[pid]?.rolled_back);

      if (rolledBack || entry.status === "ROLLED_BACK") {
        pills.push({
          key: pid,
          label: `${pid}: ${prevStatus} → ${nextStatus} (Rolled Back)`,
          tone: "amber",
        });
      } else {
        pills.push({
          key: pid,
          label: `${pid}: ${prevStatus} → ${nextStatus}`,
          tone: "emerald",
        });
      }
    }

    if (pills.length === 0 && entry.status === "BLOCKED") {
      const code = diff.blocked_reason?.code ?? "POLICY_DENIED";
      let targetId = "Action";
      try {
        const plan = JSON.parse(entry.plan_json) as {
          steps?: Array<{ params?: { payment_id?: string } }>;
        };
        const foundId = plan.steps?.find((s) => s.params?.payment_id)?.params
          ?.payment_id;
        if (foundId) targetId = foundId;
      } catch {
        // Ignore plan parse error
      }
      pills.push({
        key: "blocked",
        label: `${targetId}: BLOCKED (${code})`,
        tone: "rose",
      });
    }

    if (pills.length === 0) {
      pills.push({
        key: "readonly",
        label: "Read-only · No state mutation",
        tone: "neutral",
      });
    }

    return pills;
  } catch {
    return [
      {
        key: "raw",
        label: "State diff recorded",
        tone: "neutral",
      },
    ];
  }
}

const DIFF_PILL_STYLES: Record<DiffPill["tone"], string> = {
  emerald: "border-emerald-200 bg-emerald-50/80 text-emerald-800",
  amber: "border-amber-200 bg-amber-50/90 text-amber-800",
  rose: "border-rose-200 bg-rose-50/80 text-rose-800",
  neutral: "border-zinc-200 bg-[#F8F9FA] text-zinc-600",
};

export function AuditTrailView() {
  const auditLogs = useAppStore((s) => s.auditLogs);
  const fetchAuditLogs = useAppStore((s) => s.fetchAuditLogs);

  const [expandedPlan, setExpandedPlan] = useState<Record<number, boolean>>({});
  const [expandedDiff, setExpandedDiff] = useState<Record<number, boolean>>({});
  const [chainStatus, setChainStatus] = useState<AuditVerifyResponse | null>(
    null
  );

  useEffect(() => {
    let cancelled = false;
    api
      .verifyAuditChain()
      .then((res) => {
        if (!cancelled) setChainStatus(res);
      })
      .catch(() => {
        if (!cancelled) setChainStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [auditLogs.length]);

  const handleRefresh = () => {
    void fetchAuditLogs();
    void api
      .verifyAuditChain()
      .then((res) => setChainStatus(res))
      .catch(() => setChainStatus(null));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-zinc-900">
              Immutable Intent Audit Trail
            </h2>
            {chainStatus && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                  chainStatus.valid
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                <Lock className="h-3 w-3" />
                {chainStatus.valid
                  ? `Chain Verified (SHA-256) · ${chainStatus.checked_entries}`
                  : `Chain Integrity Error (#${chainStatus.broken_entry_id ?? "?"})`}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            Every compiled DAG, RBAC policy verdict, and state mutation diff ordered newest first.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {auditLogs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-12 text-center shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <p className="text-sm font-medium text-zinc-800">
            No intent executions logged yet
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Press{" "}
            <kbd className="rounded border border-zinc-200 bg-[#F8F9FA] px-1.5 py-0.5 font-mono text-[11px] text-zinc-700">
              ⌘K
            </kbd>{" "}
            or use the Intent Command Bar on the Payments tab to run a workflow.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {auditLogs.map((entry) => {
            const isPlanOpen = Boolean(expandedPlan[entry.id]);
            const isDiffOpen = Boolean(expandedDiff[entry.id]);
            const visualDiffs = extractVisualDiffs(entry);

            return (
              <div
                key={entry.id}
                className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          AUDIT_STATUS_STYLES[entry.status]
                        }`}
                      >
                        {entry.status === "SUCCESS" && (
                          <ShieldCheck className="h-3 w-3" />
                        )}
                        {entry.status === "BLOCKED" && (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        {entry.status === "ROLLED_BACK" && (
                          <Undo2 className="h-3 w-3" />
                        )}
                        {entry.status}
                      </span>

                      <span className="rounded-md border border-zinc-200 bg-[#F8F9FA] px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                        {entry.role}
                      </span>

                      <span className="font-mono text-xs text-zinc-400">
                        {entry.intent_id}
                      </span>
                    </div>

                    <p className="text-sm font-medium text-zinc-900">
                      “{entry.raw_query}”
                    </p>

                    {/* Visual State Diff Badges */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {visualDiffs.map((pill) => (
                        <span
                          key={pill.key}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-medium ${
                            DIFF_PILL_STYLES[pill.tone]
                          }`}
                        >
                          <ArrowRight className="h-3 w-3 opacity-70" />
                          {pill.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  <span className="font-mono text-xs text-zinc-500 tabular-nums">
                    {formatTimestamp(entry.created_at)}
                  </span>
                </div>

                <div className="mt-3.5 flex flex-wrap gap-2 border-t border-zinc-200/70 pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPlan((p) => ({
                        ...p,
                        [entry.id]: !p[entry.id],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-[#F8F9FA] px-2.5 py-1 font-mono text-xs font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    {isPlanOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    plan_json
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedDiff((d) => ({
                        ...d,
                        [entry.id]: !d[entry.id],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-[#F8F9FA] px-2.5 py-1 font-mono text-xs font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    {isDiffOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    state_diff_json
                  </button>
                </div>

                {isPlanOpen && (
                  <div className="mt-3">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      Compiled Workflow Plan
                    </div>
                    <pre className="max-h-72 overflow-auto rounded-lg border border-zinc-200 bg-[#F8F9FA] p-3 font-mono text-xs leading-relaxed text-zinc-800">
                      {prettyJson(entry.plan_json)}
                    </pre>
                  </div>
                )}

                {isDiffOpen && (
                  <div className="mt-3">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      State Diff (Before / After)
                    </div>
                    <pre className="max-h-72 overflow-auto rounded-lg border border-zinc-200 bg-[#F8F9FA] p-3 font-mono text-xs leading-relaxed text-zinc-800">
                      {prettyJson(entry.state_diff_json)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
