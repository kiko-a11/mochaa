export type Role = "child" | "parent";
export const memoryCategories = ["nickname", "preference", "fictional_character", "shared_play"] as const;
export type MemoryCategory = (typeof memoryCategories)[number];
export interface Memory { id: number; category: MemoryCategory; value: string }
export type MemoryUpdate = (Memory & { op: "add" | "update" }) | { op: "delete"; id: number };
export interface ConversationTurn { userMessage: string; assistantReply: string }
export interface ChatRequest { message: string; history: ConversationTurn[]; memories: Memory[] }
export interface BudgetState { yearMonth: string; stopped: boolean; temporarilyUnavailable?: boolean }
export interface ChatResponse {
  requestId: string;
  reply: string;
  memoryUpdates: MemoryUpdate[];
  memoryRepair?: Memory[];
  budget: BudgetState;
}
export type ApiErrorCode =
  | "INVALID_INPUT" | "UNAUTHENTICATED" | "FORBIDDEN" | "BUSY" | "SAFETY_REJECTED"
  | "BUDGET_EXHAUSTED" | "INTERNAL_ERROR" | "UPSTREAM_ERROR" | "UPSTREAM_TIMEOUT"
  | "LEASE_EXPIRED" | "BUDGET_UNAVAILABLE";
export interface ApiError {
  requestId: string;
  code: ApiErrorCode;
  budget?: BudgetState;
  reply?: string;
  memoryRepair?: Memory[];
}
export interface HistoryEntry {
  requestId: string;
  createdAt: string;
  status: "success" | "failed";
  userMessage: string;
  assistantReply: string | null;
}
export interface ParentHistoryEntry extends Omit<HistoryEntry, "status" | "userMessage"> {
  status: HistoryEntry["status"] | "safety_rejected";
  userMessage: string | null;
  rejectionReason: string | null;
}
export interface ParentHistoryDay { date: string; entries: ParentHistoryEntry[] }
export type ClientLog = { requestId: string } & (
  | { event: "memory_update_skipped"; code: "MEMORY_CHANGED" }
  | { event: "memory_write_failed"; code: "LOCAL_STORAGE_FAILURE" }
);
export function validChatMessage(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" &&
    Array.from(new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(value)).length <= 200;
}
