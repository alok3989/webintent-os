import { create } from "zustand";
import { api, planIntent } from "../lib/api";
import type { AuditLog, Payment, WorkflowPlan } from "../lib/api";

export type ActiveTab = "payments" | "audit";
export type Role = "Viewer" | "Analyst" | "Admin";
export type StatusFilter = "ALL" | "FAILED" | "CAPTURED" | "REFUNDED";

export interface AppState {
  activeTab: ActiveTab;
  role: Role;
  simulateFailure: boolean;
  statusFilter: StatusFilter;
  searchQuery: string;
  highlightedPaymentId: string | null;
  drawerPaymentId: string | null;
  payments: Payment[];
  auditLogs: AuditLog[];
  isPaletteOpen: boolean;
  isLoading: boolean;
  error: string | null;

  intentQuery: string;
  compiledPlan: WorkflowPlan | null;
  isPlanning: boolean;
  planError: string | null;

  setActiveTab: (tab: ActiveTab) => void;
  setRole: (role: Role) => void;
  setSimulateFailure: (simulateFailure: boolean) => void;
  toggleSimulateFailure: () => void;
  setStatusFilter: (statusFilter: StatusFilter) => void;
  setSearchQuery: (searchQuery: string) => void;
  setHighlightedPaymentId: (paymentId: string | null) => void;
  setDrawerPaymentId: (paymentId: string | null) => void;
  setPayments: (payments: Payment[]) => void;
  setAuditLogs: (auditLogs: AuditLog[]) => void;
  setIsPaletteOpen: (isOpen: boolean) => void;
  setIsLoading: (isLoading: boolean) => void;

  setIntentQuery: (query: string) => void;
  clearIntentPlan: () => void;
  compileIntentPlan: (query: string) => Promise<WorkflowPlan | null>;
  openAndPlanIntent: (query: string) => Promise<void>;

  fetchPayments: () => Promise<void>;
  fetchAuditLogs: () => Promise<void>;
  resetDemoData: () => Promise<void>;
}

export const useAppStore = create<AppState>((set) => ({
  activeTab: "payments",
  role: "Analyst",
  simulateFailure: false,
  statusFilter: "ALL",
  searchQuery: "",
  highlightedPaymentId: null,
  drawerPaymentId: null,
  payments: [],
  auditLogs: [],
  isPaletteOpen: false,
  isLoading: false,
  error: null,

  intentQuery: "",
  compiledPlan: null,
  isPlanning: false,
  planError: null,

  setActiveTab: (activeTab) => set({ activeTab }),
  setRole: (role) => set({ role }),
  setSimulateFailure: (simulateFailure) => set({ simulateFailure }),
  toggleSimulateFailure: () =>
    set((state) => ({ simulateFailure: !state.simulateFailure })),
  setStatusFilter: (statusFilter) => set({ statusFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setHighlightedPaymentId: (highlightedPaymentId) =>
    set({ highlightedPaymentId }),
  setDrawerPaymentId: (drawerPaymentId) => set({ drawerPaymentId }),
  setPayments: (payments) => set({ payments }),
  setAuditLogs: (auditLogs) => set({ auditLogs }),
  setIsPaletteOpen: (isPaletteOpen) => set({ isPaletteOpen }),
  setIsLoading: (isLoading) => set({ isLoading }),

  setIntentQuery: (intentQuery) => set({ intentQuery }),
  clearIntentPlan: () =>
    set({
      intentQuery: "",
      compiledPlan: null,
      planError: null,
      isPlanning: false,
    }),

  compileIntentPlan: async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return null;

    set({
      intentQuery: trimmed,
      isPlanning: true,
      planError: null,
      compiledPlan: null,
    });

    try {
      const compiled = await planIntent(trimmed);
      set({ compiledPlan: compiled, isPlanning: false });
      return compiled;
    } catch (err) {
      set({
        isPlanning: false,
        planError:
          err instanceof Error ? err.message : "Failed to compile intent plan",
      });
      return null;
    }
  },

  openAndPlanIntent: async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      set({ isPaletteOpen: true });
      return;
    }
    set({
      isPaletteOpen: true,
      intentQuery: trimmed,
      isPlanning: true,
      planError: null,
      compiledPlan: null,
    });
    try {
      const compiled = await planIntent(trimmed);
      set({ compiledPlan: compiled, isPlanning: false });
    } catch (err) {
      set({
        isPlanning: false,
        planError:
          err instanceof Error ? err.message : "Failed to compile intent plan",
      });
    }
  },

  fetchPayments: async () => {
    set({ isLoading: true, error: null });
    try {
      const payments = await api.getPayments();
      set({ payments, isLoading: false });
    } catch (err) {
      set({
        isLoading: false,
        error: err instanceof Error ? err.message : "Failed to fetch payments",
      });
    }
  },

  fetchAuditLogs: async () => {
    try {
      const auditLogs = await api.getAuditLogs();
      set({ auditLogs });
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : "Failed to fetch audit logs",
      });
    }
  },

  resetDemoData: async () => {
    set({ isLoading: true, error: null });
    try {
      await api.resetDatabase();
      const [payments, auditLogs] = await Promise.all([
        api.getPayments(),
        api.getAuditLogs(),
      ]);
      set({
        payments,
        auditLogs,
        highlightedPaymentId: null,
        drawerPaymentId: null,
        statusFilter: "ALL",
        searchQuery: "",
        isLoading: false,
      });
    } catch (err) {
      set({
        isLoading: false,
        error: err instanceof Error ? err.message : "Failed to reset demo data",
      });
    }
  },
}));
