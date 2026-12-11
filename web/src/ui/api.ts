import type {
  ApiError, BudgetState, ChatRequest, ChatResponse, ClientLog, HistoryEntry, ParentHistoryDay, Role,
} from "../shared/api-contract";

export class ApiFailure extends Error {
  constructor(
    public status: number,
    public details: Partial<ApiError> = {},
  ) {
    super("Request failed");
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new ApiFailure(response.status, details ?? {});
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const appApi = {
  async session(signal?: AbortSignal): Promise<{ role: Role; expiresAt: number } | null> {
    const session = await request<{ user?: { role?: Role }; expires?: string } | null>("/api/auth/session", { signal });
    const role = session?.user?.role;
    const expiry = Date.parse(session?.expires ?? "");
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return null;
    return role === "child" || role === "parent" ? { role, expiresAt: expiry } : null;
  },
  history: (signal?: AbortSignal) => request<HistoryEntry[]>("/api/chat/history", { signal }),
  parentHistory: (signal?: AbortSignal) => request<ParentHistoryDay[]>("/api/parent/history", { signal }),
  clearHistory: () => request<void>("/api/parent/history", { method: "DELETE" }),
  budget: (signal?: AbortSignal) => request<BudgetState>("/api/budget", { signal }),
  chat: (payload: ChatRequest, signal: AbortSignal) => request<ChatResponse>("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  }),
  logMemoryFailure: (requestId: string, reason: "changed" | "failed") => request<void>("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reason === "changed"
      ? { requestId, event: "memory_update_skipped", code: "MEMORY_CHANGED" } satisfies ClientLog
      : { requestId, event: "memory_write_failed", code: "LOCAL_STORAGE_FAILURE" } satisfies ClientLog),
  }).catch(() => console.warn("ログを送信できませんでした。")),
};
