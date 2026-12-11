import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, lte, ne, sql, type SQL } from "drizzle-orm";
import { withDb } from "../db";
import { chatHistories, chatRequests } from "../db/schema";
import type { BudgetState } from "../shared/api-contract";
import { audit } from "./audit";
import { budgetConfig, nanos, usd } from "./billing";

type Database = Parameters<Parameters<typeof withDb>[0]>[0];
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Clock = { instant: string; yearMonth: string };
export type StoredHistory = typeof chatHistories.$inferInsert;

const lockKey = 0x4d4f4348;
const leaseSeconds = 55;
const recent = sql`${chatHistories.createdAt} > clock_timestamp() - interval '720 hours'`;

async function acquireLock(tx: Transaction) {
  const { rows } = await tx.execute<{ acquired: boolean }>(
    sql`select pg_try_advisory_xact_lock(${lockKey}::bigint) as acquired`,
  );
  if (!rows[0]?.acquired) throw new Error("ledger lock unavailable");
}

export function japanYearMonth(instant: SQL) {
  return sql<string>`to_char(${instant} at time zone 'Asia/Tokyo', 'YYYY-MM')`;
}

async function clock(tx: Database | Transaction): Promise<Clock> {
  const { rows } = await tx.execute<Clock>(sql`
    select stamp::text as instant,
      ${japanYearMonth(sql`stamp`)} as "yearMonth"
    from (select clock_timestamp() as stamp) as ledger_clock
  `);
  if (!rows[0]) throw new Error("ledger clock unavailable");
  return rows[0];
}

async function balance(db: Database | Transaction, { yearMonth, instant }: Clock) {
  const [row] = await db.select({
    blocked: sql<boolean>`coalesce(bool_or(${chatRequests.processingStatus} = 'budget_rejected'), false)`,
    used: sql<string>`coalesce(sum(case
      when ${chatRequests.billingStatus} = 'confirmed' then ${chatRequests.actualAmount}
      when ${chatRequests.billingStatus} in ('reserved', 'estimated') then ${chatRequests.reservedAmount}
      else 0 end), 0)::text`,
    reversible: sql<string>`coalesce(sum(case
      when ${chatRequests.billingStatus} = 'reserved' and ${chatRequests.processingStatus} = 'processing'
        and ${chatRequests.expiresAt} > ${instant}::timestamptz then ${chatRequests.reservedAmount}
      else 0 end), 0)::text`,
  }).from(chatRequests).where(eq(chatRequests.yearMonth, yearMonth));
  if (!row) throw new Error("ledger unavailable");
  return { blocked: row.blocked, used: nanos(row.used), reversible: nanos(row.reversible) };
}

export function classifyBudget(
  yearMonth: string, monthly: bigint, reservation: bigint,
  { blocked, used, reversible }: { blocked: boolean; used: bigint; reversible: bigint },
): BudgetState {
  const remaining = monthly - used;
  if (blocked || remaining + reversible < reservation) return { yearMonth, stopped: true };
  if (remaining < reservation) return { yearMonth, stopped: false, temporarilyUnavailable: true };
  return { yearMonth, stopped: false };
}

async function stopMonth(tx: Transaction, current: Clock, yearMonth: string) {
  await tx.insert(chatRequests).values({
    requestId: randomUUID(), yearMonth, processingStatus: "budget_rejected", billingStatus: "released",
    reservedAmount: "0", createdAt: sql`${current.instant}::timestamptz`,
  });
}

export type Admission =
  | { kind: "busy" }
  | { kind: "blocked"; budget: BudgetState }
  | { kind: "admitted"; budget: BudgetState };

export async function reserve(requestId: string): Promise<Admission> {
  const { monthly, reservation } = budgetConfig();
  return withDb((db) => db.transaction(async (tx) => {
    await acquireLock(tx);
    const current = await clock(tx);
    const expires = sql<Date>`${current.instant}::timestamptz`;
    await tx.update(chatRequests).set({
      processingStatus: "expired",
      billingStatus: sql`case when ${chatRequests.billingStatus} = 'reserved'
        then 'estimated'::chat_billing_status else ${chatRequests.billingStatus} end`,
    }).where(and(eq(chatRequests.processingStatus, "processing"), lte(chatRequests.expiresAt, expires)));

    const [active] = await tx.select({ requestId: chatRequests.requestId }).from(chatRequests)
      .where(and(eq(chatRequests.processingStatus, "processing"), gt(chatRequests.expiresAt, expires))).limit(1);
    if (active) return { kind: "busy" };
    const { yearMonth } = current;
    const { blocked, used } = await balance(tx, current);
    if (blocked || monthly - used < reservation) {
      if (!blocked) await stopMonth(tx, current, yearMonth);
      return { kind: "blocked", budget: { yearMonth, stopped: true } };
    }
    await tx.insert(chatRequests).values({
      requestId, yearMonth, processingStatus: "processing", billingStatus: "reserved",
      reservedAmount: usd(reservation), createdAt: expires,
      expiresAt: sql`${expires} + ${leaseSeconds} * interval '1 second'`,
    });
    return { kind: "admitted", budget: { yearMonth, stopped: false } };
  }));
}

export async function budgetState(): Promise<BudgetState> {
  const { monthly, reservation } = budgetConfig();
  return withDb(async (db) => {
    const current = await clock(db);
    return classifyBudget(current.yearMonth, monthly, reservation, await balance(db, current));
  });
}

export type Settlement =
  | { kind: "expired" }
  | { kind: "complete"; budget: BudgetState }
  | { kind: "unavailable"; leaseConfirmed: boolean };

export async function settle(
  requestId: string,
  actual: bigint | null,
  history: StoredHistory,
): Promise<Settlement> {
  let leaseConfirmed = false;
  try {
    const { monthly, reservation } = budgetConfig();
    const result = await withDb((db) => db.transaction(async (tx) => {
      await acquireLock(tx);
      const current = await clock(tx);
      const ownsLease = and(eq(chatRequests.requestId, requestId),
        eq(chatRequests.processingStatus, "processing"), eq(chatRequests.billingStatus, "reserved"),
        gt(chatRequests.expiresAt, sql<Date>`${current.instant}::timestamptz`));
      const [owned] = await tx.select({
        yearMonth: chatRequests.yearMonth, reservedAmount: chatRequests.reservedAmount,
      }).from(chatRequests).where(ownsLease).limit(1);
      if (!owned) return { kind: "expired" } as const;
      leaseConfirmed = true;
      try {
        // The nested Drizzle transaction creates a SAVEPOINT on this connection.
        await tx.transaction(async (inner) => { await inner.insert(chatHistories).values(history); });
      } catch {
        audit("history_write_failed", requestId);
      }

      const overReservation = actual !== null && actual > nanos(owned.reservedAmount);
      await tx.update(chatRequests).set({
        processingStatus: history.status === "success" ? "completed" : "failed",
        billingStatus: actual === null ? "estimated" : actual === 0n ? "released" : "confirmed",
        actualAmount: actual !== null && actual > 0n ? usd(actual) : null,
      }).where(ownsLease);
      if (overReservation) {
        await stopMonth(tx, current, owned.yearMonth);
      }
      const budget = classifyBudget(current.yearMonth, monthly, reservation, await balance(tx, current));
      return { kind: "complete", budget, overReservation } as const;
    }));
    if (result.kind === "complete" && result.overReservation) audit("usage_over_reservation", requestId);
    return result;
  } catch {
    audit("billing_finalize_failed", requestId);
    return { kind: "unavailable", leaseConfirmed };
  }
}

export async function saveRejection(history: StoredHistory): Promise<void> {
  try {
    await withDb(async (db) => { await db.insert(chatHistories).values(history); });
  } catch {
    audit("history_write_failed", history.requestId);
  }
}

export function latestHistories() {
  return withDb((db) => db.select().from(chatHistories)
    .where(and(recent, ne(chatHistories.status, "safety_rejected")))
    .orderBy(desc(chatHistories.createdAt), desc(chatHistories.requestId)).limit(30));
}

export function parentHistories(day?: string) {
  return withDb((db) => db.select().from(chatHistories)
    .where(and(recent, day
      ? sql`(${chatHistories.createdAt} at time zone 'Asia/Tokyo')::date = ${day}::date`
      : undefined))
    .orderBy(chatHistories.createdAt, chatHistories.requestId));
}

export async function cleanup(): Promise<boolean> {
  let success = true;
  try {
    await withDb((db) => db.transaction(async (tx) => {
      await tx.delete(chatHistories).where(sql`${chatHistories.createdAt} <= clock_timestamp() - interval '720 hours'`);
    }));
  } catch {
    audit("cleanup_histories_failed");
    success = false;
  }
  try {
    await withDb((db) => db.transaction(async (tx) => {
      await acquireLock(tx);
      const { yearMonth } = await clock(tx);
      await tx.delete(chatRequests).where(and(
        sql`${chatRequests.yearMonth} < ${yearMonth}`,
        ne(chatRequests.processingStatus, "processing"), ne(chatRequests.billingStatus, "reserved"),
      ));
    }));
  } catch {
    audit("cleanup_requests_failed");
    success = false;
  }
  return success;
}

export function clearHistories(): Promise<boolean> {
  return withDb((db) => db.transaction(async (tx) => {
    await acquireLock(tx);
    const { instant } = await clock(tx);
    const [active] = await tx.select({ requestId: chatRequests.requestId }).from(chatRequests)
      .where(and(eq(chatRequests.processingStatus, "processing"), gt(chatRequests.expiresAt, sql<Date>`${instant}::timestamptz`)))
      .limit(1);
    if (active) return false;

    await tx.delete(chatHistories);
    return true;
  }));
}
