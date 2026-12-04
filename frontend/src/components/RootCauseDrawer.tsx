import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { GatewayLog } from "../lib/api";
import { formatINR, formatTimestamp, prettyJson } from "../lib/format";
import { useAppStore } from "../store/useAppStore";

export function RootCauseDrawer() {
  const drawerPaymentId = useAppStore((s) => s.drawerPaymentId);
  const payments = useAppStore((s) => s.payments);
  const setDrawerPaymentId = useAppStore((s) => s.setDrawerPaymentId);

  const [fetchState, setFetchState] = useState<{
    paymentId: string | null;
    logs: GatewayLog[];
    error: string | null;
  }>({ paymentId: null, logs: [], error: null });
  const [expandedLogIds, setExpandedLogIds] = useState<Record<number, boolean>>(
    {}
  );
  const [copiedId, setCopiedId] = useState(false);

  const loading =
    Boolean(drawerPaymentId) && fetchState.paymentId !== drawerPaymentId;
  const logs = fetchState.paymentId === drawerPaymentId ? fetchState.logs : [];
  const error =
    fetchState.paymentId === drawerPaymentId ? fetchState.error : null;

  const payment = useMemo(
    () => payments.find((p) => p.id === drawerPaymentId) ?? null,
    [payments, drawerPaymentId]
  );

  useEffect(() => {
    if (!drawerPaymentId) return;
    let cancelled = false;

    api
      .getPaymentLogs(drawerPaymentId)
      .then((data) => {
        if (cancelled) return;
        setFetchState({ paymentId: drawerPaymentId, logs: data, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setFetchState({
          paymentId: drawerPaymentId,
          logs: [],
          error:
            err instanceof Error ? err.message : "Failed to load gateway logs",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [drawerPaymentId]);

  useEffect(() => {
    if (!drawerPaymentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerPaymentId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerPaymentId, setDrawerPaymentId]);

  if (!drawerPaymentId) return null;

  const togglePayload = (id: number, currentExpanded: boolean) => {
    setExpandedLogIds((prev) => ({ ...prev, [id]: !currentExpanded }));
  };

  const handleCopyId = () => {
    void navigator.clipboard?.writeText(drawerPaymentId);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-zinc-950/25 transition-opacity"
        onClick={() => setDrawerPaymentId(null)}
        aria-hidden="true"
      />

      {/* Drawer Panel */}
      <aside
        role="dialog"
        aria-label={`Gateway Root-Cause Drawer for ${drawerPaymentId}`}
        className="relative z-50 flex h-full w-full max-w-xl flex-col border-l border-zinc-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-zinc-200/80 px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-zinc-900">
                {drawerPaymentId}
              </span>
              <button
                type="button"
                onClick={handleCopyId}
                title="Copy Payment ID"
                aria-label="Copy Payment ID"
                className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-[#F8F9FA] px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900"
              >
                {copiedId ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span className="text-emerald-700">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              {payment && (
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    payment.status === "FAILED"
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : payment.status === "REFUNDED"
                        ? "border-zinc-200 bg-zinc-100 text-zinc-700"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {payment.status}
                </span>
              )}
              {payment?.gateway_error_code && (
                <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-xs font-medium text-rose-700">
                  {payment.gateway_error_code}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              Root-Cause Diagnostic Timeline &amp; Gateway Telemetry
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDrawerPaymentId(null)}
            aria-label="Close drawer"
            className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {payment && (
            <div className="grid grid-cols-2 gap-4 rounded-xl border border-zinc-200/80 bg-[#F8F9FA] p-4 text-xs">
              <div>
                <span className="text-zinc-500">Customer</span>
                <p className="mt-0.5 font-medium text-zinc-900">
                  {payment.customer_name}
                </p>
              </div>
              <div>
                <span className="text-zinc-500">Amount</span>
                <p className="mt-0.5 font-mono font-semibold text-zinc-900 tabular-nums">
                  {formatINR(payment.amount)}
                </p>
              </div>
              <div>
                <span className="text-zinc-500">Order Reference</span>
                <p className="mt-0.5 font-mono text-xs text-zinc-700">
                  {payment.order_id}
                </p>
              </div>
              <div>
                <span className="text-zinc-500">Created At</span>
                <p className="mt-0.5 font-mono text-xs text-zinc-700 tabular-nums">
                  {formatTimestamp(payment.created_at)}
                </p>
              </div>
              {payment.note && (
                <div className="col-span-2 border-t border-zinc-200/80 pt-3">
                  <span className="text-zinc-500">Operational Note</span>
                  <p className="mt-0.5 text-zinc-800">{payment.note}</p>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                <Terminal className="h-3.5 w-3.5 text-zinc-700" />
                Gateway Execution Logs ({logs.length})
              </h3>
            </div>

            {loading ? (
              <div className="rounded-xl border border-zinc-200/80 bg-[#F8F9FA] p-6 text-center text-xs text-zinc-500">
                Fetching gateway telemetry for {drawerPaymentId}...
              </div>
            ) : error ? (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : logs.length === 0 ? (
              <div className="rounded-xl border border-zinc-200/80 bg-[#F8F9FA] p-6 text-center text-xs text-zinc-500">
                No gateway logs recorded for this payment.
              </div>
            ) : (
              <ol className="relative ml-2.5 space-y-4 border-l border-zinc-200 pl-5">
                {logs.map((log) => {
                  const isError = log.level === "ERROR";
                  const isExpanded = expandedLogIds[log.id] ?? isError;
                  return (
                    <li key={log.id} className="relative">
                      <span
                        className={`absolute -left-[25px] top-2 h-2.5 w-2.5 rounded-full ring-4 ring-white ${
                          isError ? "bg-rose-500" : "bg-emerald-500"
                        }`}
                      />

                      <div
                        className={`rounded-xl border p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${
                          isError
                            ? "border-rose-200 bg-rose-50/40"
                            : "border-zinc-200/80 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              isError
                                ? "bg-rose-100 text-rose-700"
                                : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {log.level}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-500 tabular-nums">
                            <Clock className="h-3 w-3" />
                            {formatTimestamp(log.timestamp)}
                          </span>
                        </div>

                        <p className="mt-2 text-xs leading-relaxed text-zinc-800">
                          {log.message}
                        </p>

                        <button
                          type="button"
                          onClick={() => togglePayload(log.id, isExpanded)}
                          className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition hover:text-zinc-900"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          Raw JSON Payload
                        </button>

                        {isExpanded && (
                          <pre className="mt-2 overflow-x-auto rounded-lg border border-zinc-200 bg-[#F8F9FA] p-3 font-mono text-xs leading-relaxed text-zinc-800">
                            {prettyJson(log.raw_payload)}
                          </pre>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
