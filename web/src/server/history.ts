import type { HistoryEntry, ParentHistoryDay, ParentHistoryEntry } from "../shared/api-contract";
import type { StoredHistory } from "./ledger";

type Row = Omit<StoredHistory, "createdAt" | "assistantReply" | "userMessage" | "rejectionReason"> & {
  createdAt: Date;
  userMessage: string | null;
  assistantReply: string | null;
  rejectionReason: string | null;
};

const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function validDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Takes at most 30 rows in descending (createdAt, requestId) order from the ledger. */
export function roomHistory(rows: Row[]): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  let successes = 0;
  for (const row of rows.slice(0, 30)) {
    if (row.status === "safety_rejected" || row.userMessage === null) continue;
    entries.push({
      requestId: row.requestId, createdAt: row.createdAt.toISOString(), status: row.status,
      userMessage: row.userMessage, assistantReply: row.assistantReply,
    });
    if (row.status === "success" && ++successes === 5) break;
  }
  return entries.reverse();
}

export function groupedHistory(rows: Row[]): ParentHistoryDay[] {
  const grouped = new Map<string, ParentHistoryEntry[]>();
  for (const row of rows) {
    const date = day.format(row.createdAt);
    const entry: ParentHistoryEntry = {
      requestId: row.requestId, createdAt: row.createdAt.toISOString(), status: row.status,
      userMessage: row.userMessage, assistantReply: row.assistantReply, rejectionReason: row.rejectionReason,
    };
    const entries = grouped.get(date);
    if (entries) entries.push(entry);
    else grouped.set(date, [entry]);
  }
  return [...grouped].map(([date, entries]) => ({ date, entries }));
}
