const envApiUrl = (
  import.meta.env.VITE_API_URL as string | undefined
)?.trim();

export const API_BASE_URL = envApiUrl
  ? envApiUrl.replace(/\/+$/, "")
  : import.meta.env.DEV
    ? "http://localhost:8000"
    : "";

export type PaymentStatus = "CAPTURED" | "FAILED" | "REFUNDED" | "PENDING";

export interface Payment {
  id: string;
  order_id: string;
  customer_name: string;
  amount: number;
  status: PaymentStatus;
  gateway_error_code: string | null;
  note: string | null;
  created_at: string;
}

export interface GatewayLog {
  id: number;
  payment_id: string;
  timestamp: string;
  level: "INFO" | "ERROR";
  message: string;
  raw_payload: string;
}

export interface AuditLog {
  id: number;
  intent_id: string;
  raw_query: string;
  role: string;
  plan_json: string;
  status: "SUCCESS" | "BLOCKED" | "ROLLED_BACK";
  state_diff_json: string;
  prev_hash?: string;
  entry_hash?: string;
  created_at: string;
}

export interface AuditVerifyResponse {
  valid: boolean;
  checked_entries: number;
  broken_entry_id?: number | null;
}

export interface WorkflowUiEffect {
  route?: string | null;
  filter?: {
    status?: string;
    search?: string;
    min_amount?: number;
    max_amount?: number;
  } | null;
  highlight_id?: string | null;
  open_drawer?: string | null;
}

export interface WorkflowStep {
  step_id: string;
  action: string;
  label: string;
  params: Record<string, unknown>;
  depends_on: string[];
  requires_permission: string | null;
  ui_effect: WorkflowUiEffect;
}

export interface WorkflowPlan {
  intent_id: string;
  raw_query: string;
  summary: string;
  steps: WorkflowStep[];
  plan_signature?: string;
}

export interface PolicyResult {
  allowed: boolean;
  code: string;
  reason: string;
}

export interface ExecutedStepResult {
  step_id: string;
  action: string;
  label: string;
  status: "SUCCESS" | "BLOCKED" | "ROLLED_BACK";
  policy: PolicyResult;
  ui_effect: WorkflowUiEffect;
  output: Record<string, unknown> | null;
  error?: string;
}

export interface IntentExecutionResult {
  intent_id: string;
  raw_query: string;
  role: string;
  status: "SUCCESS" | "BLOCKED" | "ROLLED_BACK";
  blocked_reason: PolicyResult | null;
  audit_log_id: number;
  state_diff: Record<string, unknown>;
  steps: ExecutedStepResult[];
  updated_payments: Payment[];
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => response.statusText);
    try {
      const parsed = JSON.parse(errorText) as {
        detail?: string | { code?: string; message?: string };
      };
      if (typeof parsed.detail === "string") {
        throw new Error(parsed.detail);
      }
      if (parsed.detail && typeof parsed.detail === "object") {
        const prefix = parsed.detail.code ? `[${parsed.detail.code}] ` : "";
        throw new Error(
          `${prefix}${parsed.detail.message ?? response.statusText}`
        );
      }
    } catch (inner) {
      if (inner instanceof Error && !inner.message.startsWith("API ")) {
        throw inner;
      }
    }
    throw new Error(`API ${response.status}: ${errorText}`);
  }

  return response.json() as Promise<T>;
}

export function planIntent(query: string): Promise<WorkflowPlan> {
  return request<WorkflowPlan>("/api/intent/plan", {
    method: "POST",
    body: JSON.stringify({ query }),
  });
}

export function executeIntent(
  plan: WorkflowPlan,
  role: string,
  simulateFailure: boolean
): Promise<IntentExecutionResult> {
  return request<IntentExecutionResult>("/api/intent/execute", {
    method: "POST",
    body: JSON.stringify({
      plan,
      role,
      simulate_failure: simulateFailure,
    }),
  });
}

export const api = {
  getPayments: (params?: { status?: string; search?: string }) => {
    const query = new URLSearchParams();
    if (params?.status && params.status !== "ALL") {
      query.set("status", params.status);
    }
    if (params?.search?.trim()) {
      query.set("search", params.search.trim());
    }
    const qs = query.toString();
    return request<Payment[]>(`/api/payments${qs ? `?${qs}` : ""}`);
  },

  getPaymentLogs: (paymentId: string) =>
    request<GatewayLog[]>(`/api/payments/${encodeURIComponent(paymentId)}/logs`),

  getAuditLogs: () => request<AuditLog[]>("/api/audit"),

  verifyAuditChain: () => request<AuditVerifyResponse>("/api/audit/verify"),

  resetDatabase: () =>
    request<{ status: string; payments_seeded: number }>("/api/reset", {
      method: "POST",
    }),

  planIntent,
  executeIntent,
};
