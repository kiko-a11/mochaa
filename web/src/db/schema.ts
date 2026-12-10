import { sql } from "drizzle-orm";
import { check, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const processingStatus = pgEnum("chat_processing_status", [
  "processing", "completed", "failed", "expired", "budget_rejected",
]);
export const billingStatus = pgEnum("chat_billing_status", [
  "reserved", "confirmed", "released", "estimated",
]);
export const historyStatus = pgEnum("chat_history_status", [
  "success", "failed", "safety_rejected",
]);

export const chatRequests = pgTable("chat_requests", {
  requestId: uuid("request_id").primaryKey(),
  yearMonth: varchar("year_month", { length: 7 }).notNull(),
  processingStatus: processingStatus("processing_status").notNull(),
  billingStatus: billingStatus("billing_status").notNull(),
  reservedAmount: numeric("reserved_amount", { precision: 16, scale: 9 }).notNull(),
  actualAmount: numeric("actual_amount", { precision: 16, scale: 9 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
}, (row) => [
  check("chat_requests_year_month_format", sql`${row.yearMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("chat_requests_amounts_nonnegative", sql`
    ${row.reservedAmount} >= 0 AND ${row.reservedAmount} <> 'NaN'::numeric
    AND (${row.actualAmount} IS NULL OR (${row.actualAmount} >= 0 AND ${row.actualAmount} <> 'NaN'::numeric))
  `),
  check("chat_requests_confirmed_actual",
    sql`(${row.billingStatus} = 'confirmed') = (${row.actualAmount} IS NOT NULL)`),
  check("chat_requests_expiry", sql`
    (${row.processingStatus} <> 'processing' OR ${row.expiresAt} IS NOT NULL)
    AND (${row.expiresAt} IS NULL OR ${row.expiresAt} > ${row.createdAt})
  `),
  check("chat_requests_rejected_zero", sql`
    ${row.processingStatus} <> 'budget_rejected'
    OR (${row.billingStatus} = 'released' AND ${row.reservedAmount} = 0 AND ${row.expiresAt} IS NULL)
  `),
]);

export const chatHistories = pgTable("chat_histories", {
  requestId: uuid("request_id").primaryKey(),
  status: historyStatus("status").notNull(),
  userMessage: text("user_message"),
  assistantReply: text("assistant_reply"),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (row) => [
  check("chat_histories_payload", sql`
    (${row.status} = 'success' AND ${row.userMessage} IS NOT NULL
      AND ${row.assistantReply} IS NOT NULL AND ${row.rejectionReason} IS NULL)
    OR (${row.status} = 'failed' AND ${row.userMessage} IS NOT NULL
      AND ${row.assistantReply} IS NULL AND ${row.rejectionReason} IS NULL)
    OR (${row.status} = 'safety_rejected' AND ${row.rejectionReason} IS NOT NULL
      AND (${row.userMessage} IS NULL OR ${row.assistantReply} IS NULL))
  `),
]);
