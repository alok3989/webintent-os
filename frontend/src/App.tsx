import { useEffect } from "react";
import {
  Command,
  CreditCard,
  RotateCcw,
  ScrollText,
  Terminal,
} from "lucide-react";
import { AuditTrailView } from "./components/AuditTrailView";
import { CommandPalette } from "./components/CommandPalette";
import { PaymentsTable } from "./components/PaymentsTable";
import { RootCauseDrawer } from "./components/RootCauseDrawer";
import { useAppStore } from "./store/useAppStore";
import type { Role } from "./store/useAppStore";

const ROLES: Role[] = ["Viewer", "Analyst", "Admin"];

const ROLE_HINTS: Record<Role, string> = {
  Viewer: "Viewer · Read-only",
  Analyst: "Analyst · Refund cap ₹5,000",
  Admin: "Admin · Unrestricted",
};

export function App() {
  const activeTab = useAppStore((s) => s.activeTab);
  const role = useAppStore((s) => s.role);
  const simulateFailure = useAppStore((s) => s.simulateFailure);
  const payments = useAppStore((s) => s.payments);
  const auditLogs = useAppStore((s) => s.auditLogs);
  const isLoading = useAppStore((s) => s.isLoading);
  const error = useAppStore((s) => s.error);

  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setRole = useAppStore((s) => s.setRole);
  const toggleSimulateFailure = useAppStore((s) => s.toggleSimulateFailure);
  const setIsPaletteOpen = useAppStore((s) => s.setIsPaletteOpen);
  const fetchPayments = useAppStore((s) => s.fetchPayments);
  const fetchAuditLogs = useAppStore((s) => s.fetchAuditLogs);
  const resetDemoData = useAppStore((s) => s.resetDemoData);

  useEffect(() => {
    void fetchPayments();
    void fetchAuditLogs();
  }, [fetchPayments, fetchAuditLogs]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsPaletteOpen(!useAppStore.getState().isPaletteOpen);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setIsPaletteOpen]);

  return (
    <div className="flex min-h-screen bg-[#F8F9FA] text-zinc-900">
      {/* Left Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-zinc-200/80 bg-white">
        <div className="flex items-center gap-2.5 border-b border-zinc-200/80 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)]">
            <Terminal className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-zinc-900">
              WebIntentOS
            </div>
            <div className="text-[11px] font-medium text-zinc-500">
              Operations Console
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          <button
            type="button"
            onClick={() => setActiveTab("payments")}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition ${
              activeTab === "payments"
                ? "bg-zinc-100 font-medium text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <CreditCard
                className={`h-4 w-4 ${
                  activeTab === "payments" ? "text-zinc-900" : "text-zinc-400"
                }`}
              />
              Payments
            </span>
            <span className="rounded-md bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-700 tabular-nums">
              {payments.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition ${
              activeTab === "audit"
                ? "bg-zinc-100 font-medium text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <ScrollText
                className={`h-4 w-4 ${
                  activeTab === "audit" ? "text-zinc-900" : "text-zinc-400"
                }`}
              />
              Audit Trail
            </span>
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
                auditLogs.length > 0
                  ? "bg-zinc-900 text-white"
                  : "bg-zinc-200/70 text-zinc-600"
              }`}
            >
              {auditLogs.length}
            </span>
          </button>
        </nav>

        <div className="space-y-2.5 border-t border-zinc-200/80 p-3">
          <div className="flex items-center justify-between rounded-lg border border-zinc-200/80 bg-[#F8F9FA] px-3 py-2 text-[11px] text-zinc-600">
            <span className="flex items-center gap-2 font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Engine Online
            </span>
            <span className="font-mono text-zinc-400 tabular-nums">:8000</span>
          </div>

          <button
            type="button"
            onClick={() => void resetDemoData()}
            disabled={isLoading}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-50"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
            />
            Reset Demo DB
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 bg-white/95 px-6 py-3 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-semibold tracking-tight text-zinc-900">
              {activeTab === "payments"
                ? "Payments Ledger"
                : "Immutable Audit Trail"}
            </h1>
            <span className="hidden h-4 w-px bg-zinc-200 sm:inline-block" />
            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              className="inline-flex items-center gap-2.5 rounded-lg border border-zinc-200/90 bg-[#F8F9FA] px-3 py-1.5 text-xs text-zinc-500 transition hover:border-zinc-300 hover:bg-zinc-100/70 hover:text-zinc-900"
            >
              <Command className="h-3.5 w-3.5 text-zinc-500" />
              <span>Express Intent...</span>
              <kbd className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-500 shadow-[0_1px_0_rgba(0,0,0,0.04)]">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Role Switcher + Inline Capability Hint */}
            <div className="flex items-center gap-2.5">
              <div
                className="inline-flex items-center rounded-lg border border-zinc-200/80 bg-zinc-100/80 p-0.5"
                role="group"
                aria-label="Operator Role Switcher"
              >
                {ROLES.map((item) => {
                  const isActive = role === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setRole(item)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        isActive
                          ? "bg-white text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                          : "text-zinc-500 hover:text-zinc-900"
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
              <span className="hidden text-xs font-medium text-zinc-500 tabular-nums lg:inline">
                {ROLE_HINTS[role]}
              </span>
            </div>

            <span className="hidden h-4 w-px bg-zinc-200 sm:inline-block" />

            {/* Chaos Mode Toggle (Simulate 503 Failure) */}
            <button
              type="button"
              role="switch"
              aria-checked={simulateFailure}
              onClick={toggleSimulateFailure}
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                simulateFailure
                  ? "border-rose-300 bg-rose-50/80 text-rose-800 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                  : "border-zinc-200/90 bg-white text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-zinc-300 hover:text-zinc-900"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full transition-colors ${
                  simulateFailure ? "bg-rose-500" : "bg-zinc-300"
                }`}
              />
              <span>Simulate 503 Failure</span>
              <span
                className={`relative ml-0.5 inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  simulateFailure ? "bg-rose-600" : "bg-zinc-200"
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                    simulateFailure ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
              {error}
            </div>
          )}

          {activeTab === "payments" ? <PaymentsTable /> : <AuditTrailView />}
        </main>
      </div>

      {/* Root-Cause Slide-Over Drawer */}
      <RootCauseDrawer />

      {/* Intent Command Palette & Docked Execution Stepper */}
      <CommandPalette />
    </div>
  );
}

export default App;
