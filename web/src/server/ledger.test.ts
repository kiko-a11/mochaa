// @vitest-environment node
import { PgDialect } from "drizzle-orm/pg-core";
import { getTableName, type SQL } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: [] as string[],
  insert: [] as unknown[],
  update: [] as unknown[],
  select: [] as unknown[][],
  failHistory: false,
  failUpdate: false,
  failHistoryDelete: false,
  locked: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("../db", () => {
  const dialect = new PgDialect();
  function capture(value: SQL) { return dialect.sqlToQuery(value).sql; }
  const insert = {
    insert: () => ({ values: async (values: unknown) => {
      state.events.push("insert");
      state.insert.push(values);
      if (state.failHistory) throw new Error("test history error");
    } }),
  };
  function where() {
    state.events.push("select");
    const result = Promise.resolve(state.select.shift() ?? []);
    return Object.assign(result, { limit: () => result });
  }
  const tx = {
    execute: async (value: SQL) => {
      const query = capture(value);
      if (query.includes("advisory")) {
        state.events.push("lock");
        return { rows: [{ acquired: state.locked }] };
      }
      state.events.push("clock");
      return { rows: [{ instant: "2026-12-09 15:01:00+00", yearMonth: "2026-12" }] };
    },
    select: () => ({ from: () => ({ where }) }),
    update: () => ({ set: (values: unknown) => ({ where: async () => {
      state.events.push("update");
      state.update.push(values);
      if (state.failUpdate) throw new Error("test update error");
    } }) }),
    ...insert,
    delete: (table: Parameters<typeof getTableName>[0]) => ({ where: async () => {
      const name = getTableName(table);
      state.events.push(`delete:${name}`);
      if (name === "chat_histories" && state.failHistoryDelete) throw new Error("test cleanup error");
    } }),
    transaction: async (action: (inner: typeof insert) => Promise<unknown>) => {
      state.events.push("savepoint");
      return action(insert);
    },
  };
  const db = {
    transaction: async (action: (inner: typeof tx) => Promise<unknown>) => {
      state.events.push("transaction");
      return action(tx);
    },
  };
  return { withDb: (action: (value: typeof db) => Promise<unknown>) => action(db) };
});

import { classifyBudget, cleanup, reserve, settle } from "./ledger";

const requestId = "00000000-0000-4000-8000-000000000001";
const history = { requestId, status: "success" as const, userMessage: "hello", assistantReply: "hello" };

beforeEach(() => {
  state.events = [];
  state.select = [];
  state.insert = [];
  state.update = [];
  state.failHistory = false;
  state.failUpdate = false;
  state.failHistoryDelete = false;
  state.locked = true;
});

test("recovers expired reservations before checking the globally active lease", async () => {
  state.select = [[{ requestId }]];
  expect(await reserve(requestId)).toEqual({ kind: "busy" });
  expect(state.events).toEqual(["transaction", "lock", "clock", "update", "select"]);
});

test("a shortfall latches the month under the same lock instead of reserving", async () => {
  state.select = [[], [{ blocked: false, used: "2.90", reversible: "0" }]];
  expect(await reserve(requestId)).toMatchObject({ kind: "blocked", budget: { stopped: true } });
  expect(state.events).toEqual(["transaction", "lock", "clock", "update", "select", "select", "insert"]);
  expect(state.insert[0]).toMatchObject({ processingStatus: "budget_rejected", billingStatus: "released", reservedAmount: "0" });
});

test("history failure stays in the savepoint; the result still settles and bills", async () => {
  state.select = [[{ yearMonth: "2026-12", reservedAmount: "0.21536" }], [{ blocked: false, used: "0.000001", reversible: "0" }]];
  state.failHistory = true;
  expect(await settle(requestId, 1000n, history)).toMatchObject({ kind: "complete" });
  expect(state.events).toEqual(["transaction", "lock", "clock", "select", "savepoint", "insert", "update", "select"]);
  expect(state.update[0]).toMatchObject({ processingStatus: "completed", billingStatus: "confirmed", actualAmount: "0.000001000" });
});

test("a missing lease does not touch history or billing", async () => {
  state.select = [[]];
  expect(await settle(requestId, null, history)).toEqual({ kind: "expired" });
  expect(state.events).toEqual(["transaction", "lock", "clock", "select"]);
});

test("unverified locks and failed settlement with a verified lease are distinguishable", async () => {
  state.locked = false;
  expect(await settle(requestId, null, history)).toEqual({ kind: "unavailable", leaseConfirmed: false });
  state.locked = true;
  state.select = [[{ yearMonth: "2026-12", reservedAmount: "0.21536" }]];
  state.failUpdate = true;
  expect(await settle(requestId, null, history)).toEqual({ kind: "unavailable", leaseConfirmed: true });
});

test("a reversible reservation alone is temporary; settled shortfall or a durable marker is monthly", () => {
  const yearMonth = "2026-12";
  expect(classifyBudget(yearMonth, 300n, 20n, { used: 290n, reversible: 20n, blocked: false }))
    .toEqual({ yearMonth, stopped: false, temporarilyUnavailable: true });
  expect(classifyBudget(yearMonth, 300n, 20n, { used: 290n, reversible: 5n, blocked: false }))
    .toEqual({ yearMonth, stopped: true });
  expect(classifyBudget(yearMonth, 300n, 20n, { used: 0n, reversible: 0n, blocked: true }))
    .toEqual({ yearMonth, stopped: true });
  expect(classifyBudget(yearMonth, 300n, 20n, { used: 280n, reversible: 0n, blocked: false }))
    .toEqual({ yearMonth, stopped: false });
});

test("the cleanup transactions remain independent after the first table fails", async () => {
  state.failHistoryDelete = true;
  expect(await cleanup()).toBe(false);
  expect(state.events).toEqual([
    "transaction", "delete:chat_histories",
    "transaction", "lock", "clock", "delete:chat_requests",
  ]);
});
