import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Command,
  Eye,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { PaymentStatus } from "../lib/api";
import { formatINR, formatTimestamp } from "../lib/format";
import { useAppStore } from "../store/useAppStore";
import type { StatusFilter } from "../store/useAppStore";

const STATUS_CHIPS: StatusFilter[] = ["ALL", "FAILED", "CAPTURED", "REFUNDED"];

const QUICK_RUN_PRESETS = [
  "Find why payment PAY-4821 failed and issue a refund if under ₹5,000",
  "Refund payment PAY-4825",
  "Show all failed payments and export a CSV report",
];

const STATUS_BADGE_STYLES: Record<PaymentStatus, string> = {
  CAPTURED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  FAILED: "border-rose-200 bg-rose-50 text-rose-700",
  REFUNDED: "border-zinc-200 bg-zinc-100 text-zinc-700",
  PENDING: "border-amber-200 bg-amber-50 text-amber-700",
};

export function PaymentsTable() {
  const payments = useAppStore((s) => s.payments);
  const statusFilter = useAppStore((s) => s.statusFilter);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const highlightedPaymentId = useAppStore((s) => s.highlightedPaymentId);
  const drawerPaymentId = useAppStore((s) => s.drawerPaymentId);
  const isLoading = useAppStore((s) => s.isLoading);
  const setStatusFilter = useAppStore((s) => s.setStatusFilter);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const setDrawerPaymentId = useAppStore((s) => s.setDrawerPaymentId);
  const openAndPlanIntent = useAppStore((s) => s.openAndPlanIntent);

  const [heroIntent, setHeroIntent] = useState("");
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());

  const kpis = useMemo(() => {
    const totalCount = payments.length;
    const failedCount = payments.filter((p) => p.status === "FAILED").length;
    const refundedCount = payments.filter((p) => p.status === "REFUNDED").length;
    const totalVolume = payments.reduce((sum, p) => sum + p.amount, 0);
    const capturedCount = payments.filter((p) => p.status === "CAPTURED").length;
    return {
      totalCount,
      failedCount,
      refundedCount,
      capturedCount,
      totalVolume,
    };
  }, [payments]);

  const filteredPayments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== "ALL" && p.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      return (
        p.id.toLowerCase().includes(query) ||
        p.order_id.toLowerCase().includes(query) ||
        p.customer_name.toLowerCase().includes(query) ||
        (p.gateway_error_code ?? "").toLowerCase().includes(query) ||
        (p.note ?? "").toLowerCase().includes(query)
      );
    });
  }, [payments, statusFilter, searchQuery]);

  useEffect(() => {
    if (!highlightedPaymentId) return;
    const row = rowRefs.current.get(highlightedPaymentId);
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedPaymentId, filteredPayments.length]);

  const chipCount = (chip: StatusFilter) => {
    if (chip === "ALL") return kpis.totalCount;
    if (chip === "FAILED") return kpis.failedCount;
    if (chip === "CAPTURED") return kpis.capturedCount;
    return kpis.refundedCount;
  };

  const handleHeroSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!heroIntent.trim()) return;
    void openAndPlanIntent(heroIntent);
    setHeroIntent("");
  };

  return (
    <div className="space-y-5">
      {/* Inline Hero Intent Bar */}
      <section
        aria-label="Intent Command Bar"
        className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
      >
        <form
          onSubmit={handleHeroSubmit}
          className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
        >
          <div className="relative flex flex-1 items-center rounded-lg border border-zinc-200 bg-[#F8F9FA] px-3.5 py-2.5 transition focus-within:border-zinc-900 focus-within:bg-white focus-within:ring-2 focus-within:ring-zinc-900/10">
            <Command className="mr-2.5 h-4 w-4 shrink-0 text-zinc-400" />
            <input
              type="text"
              value={heroIntent}
              onChange={(e) => setHeroIntent(e.target.value)}
              placeholder="Tell WebIntentOS what to do... e.g., Investigate PAY-4821 and refund if under ₹5,000"
              aria-label="Hero intent input"
              className="w-full bg-transparent text-sm text-zinc-900 placeholder-zinc-400 outline-none"
            />
            <kbd className="ml-2 hidden shrink-0 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-500 sm:inline-block">
              ⌘K
            </kbd>
          </div>

          <button
            type="submit"
            disabled={!heroIntent.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Plan Workflow</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>

        {/* 3 Quick-Run Chips */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
            <Sparkles className="h-3 w-3" />
            Quick-run:
          </span>
          {QUICK_RUN_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => void openAndPlanIntent(preset)}
              className="rounded-md border border-zinc-200/90 bg-[#F8F9FA] px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900"
            >
              {preset}
            </button>
          ))}
        </div>
      </section>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="text-xs font-medium text-zinc-500">Total Payments</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
              {kpis.totalCount}
            </span>
            <span className="text-[11px] text-zinc-400">14d ledger</span>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="text-xs font-medium text-zinc-500">
            Failed Transactions
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-semibold tracking-tight text-rose-600 tabular-nums">
              {kpis.failedCount}
            </span>
            <span className="text-[11px] text-zinc-400">Requires triage</span>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="text-xs font-medium text-zinc-500">Total Volume</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
              {formatINR(kpis.totalVolume)}
            </span>
            <span className="text-[11px] text-zinc-400">INR gross</span>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="text-xs font-medium text-zinc-500">
            Refunded Count
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
              {kpis.refundedCount}
            </span>
            <span className="text-[11px] text-zinc-400">Settled reversals</span>
          </div>
        </div>
      </div>

      {/* Ledger Card: Filter Bar + Table */}
      <div className="overflow-hidden rounded-xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        {/* Filter Bar */}
        <div className="flex flex-col gap-3 border-b border-zinc-200/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Status filter"
          >
            {STATUS_CHIPS.map((chip) => {
              const active = statusFilter === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setStatusFilter(chip)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                  }`}
                >
                  <span>{chip}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      active
                        ? "bg-zinc-700 text-zinc-100"
                        : "bg-zinc-100 text-zinc-500"
                    }`}
                  >
                    {chipCount(chip)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter PAY-ID, order, customer..."
              aria-label="Search payments"
              className="w-full rounded-lg border border-zinc-200 bg-[#F8F9FA] py-1.5 pl-8 pr-7 text-xs text-zinc-900 placeholder-zinc-400 outline-none transition focus:border-zinc-900 focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-200/80 bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5">Payment ID</th>
                <th className="px-4 py-2.5">Order ID</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Gateway Error</th>
                <th className="px-4 py-2.5 text-right">Created</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/70">
              {isLoading && payments.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-xs text-zinc-500"
                  >
                    Loading live payment ledger...
                  </td>
                </tr>
              ) : filteredPayments.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-xs text-zinc-500"
                  >
                    No payments match the active filter criteria.
                  </td>
                </tr>
              ) : (
                filteredPayments.map((payment) => {
                  const isHighlighted = highlightedPaymentId === payment.id;
                  const isSelected = drawerPaymentId === payment.id;
                  const canRefund =
                    payment.status === "FAILED" ||
                    payment.status === "CAPTURED";

                  return (
                    <tr
                      key={payment.id}
                      ref={(el) => {
                        if (el) {
                          rowRefs.current.set(payment.id, el);
                        } else {
                          rowRefs.current.delete(payment.id);
                        }
                      }}
                      onClick={() => setDrawerPaymentId(payment.id)}
                      className={`group cursor-pointer transition-colors ${
                        isHighlighted
                          ? "bg-amber-50/70"
                          : isSelected
                            ? "bg-zinc-50"
                            : "hover:bg-zinc-50/90"
                      }`}
                    >
                      <td
                        className={`border-l-[3px] px-4 py-3 align-middle ${
                          isHighlighted
                            ? "border-l-zinc-900"
                            : "border-l-transparent"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-zinc-900">
                            {payment.id}
                          </span>
                          {isHighlighted && (
                            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                              Target
                            </span>
                          )}
                        </div>
                        {payment.note && (
                          <p className="mt-0.5 max-w-[230px] truncate text-[11px] text-zinc-500">
                            {payment.note}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 align-middle font-mono text-xs text-zinc-500">
                        {payment.order_id}
                      </td>
                      <td className="px-4 py-3 align-middle text-xs font-medium text-zinc-900">
                        {payment.customer_name}
                      </td>
                      <td className="px-4 py-3 align-middle text-right font-mono text-xs font-semibold text-zinc-900 tabular-nums">
                        {formatINR(payment.amount)}
                      </td>
                      <td className="px-4 py-3 align-middle">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            STATUS_BADGE_STYLES[payment.status]
                          }`}
                        >
                          {payment.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 align-middle">
                        {payment.gateway_error_code ? (
                          <span className="inline-flex rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-xs font-medium text-rose-700">
                            {payment.gateway_error_code}
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-300">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-middle text-right font-mono text-xs text-zinc-500 tabular-nums">
                        {formatTimestamp(payment.created_at)}
                      </td>
                      <td className="px-4 py-3 align-middle text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawerPaymentId(payment.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 shadow-[0_1px_1px_rgba(0,0,0,0.03)] hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
                          >
                            <Eye className="h-3 w-3" />
                            Inspect
                          </button>
                          {canRefund && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openAndPlanIntent(
                                  `Refund payment ${payment.id}`
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-1 text-[11px] font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.06)] hover:bg-zinc-800"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Refund
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
