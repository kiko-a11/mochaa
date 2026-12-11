// @vitest-environment node
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { verifiedDevelopmentDatabase } from "../../scripts/dev-database.mjs";
import { withDb } from "../db";
import { chatHistories, chatRequests } from "../db/schema";
import { performChat } from "./chat-service";
import { mockModel } from "./claude";
import { budgetState, cleanup, japanYearMonth, latestHistories, parentHistories, reserve, saveRejection, settle } from "./ledger";

vi.mock("server-only", () => ({}));

describe.skipIf(process.env.RUN_NEON_INTEGRATION !== "1")("isolated development Neon integration", () => {
  const fixtures = new Set<string>();
  let safeTarget = false;

  beforeAll(async () => {
    config({ path: ".env.local", quiet: true });
    const target = verifiedDevelopmentDatabase();
    vi.stubEnv("DATABASE_URL", target);
    const { rows } = await withDb((db) => db.execute<{ correct: boolean; ready: boolean }>(sql`
      select current_database() = ${process.env.DEV_DATABASE_EXPECTED_NAME} as correct,
        exists (select 1 from mochaa_migrations.__drizzle_migrations)
        and not exists (select 1 from public.chat_requests)
        and not exists (select 1 from public.chat_histories) as ready
    `)).catch(() => { throw new Error("Verified development database check failed"); });
    if (!rows[0]?.correct || !rows[0]?.ready) {
      throw new Error("Neon integration requires an isolated and migrated database with empty application tables");
    }
    safeTarget = true;
    vi.stubEnv("MONTHLY_API_BUDGET_USD", "3.00");
    vi.stubEnv("API_RESERVATION_USD", "0.21536");
  }, 60_000);

  afterEach(async () => {
    if (!safeTarget || fixtures.size === 0) return;
    const ids = [...fixtures];
    await withDb((db) => db.transaction(async (tx) => {
      await tx.delete(chatHistories).where(inArray(chatHistories.requestId, ids));
      await tx.delete(chatRequests).where(inArray(chatRequests.requestId, ids));
    })).catch(() => { throw new Error("Neon fixture cleanup failed"); });
    fixtures.clear();
    vi.stubEnv("MONTHLY_API_BUDGET_USD", "3.00");
  }, 60_000);

  afterAll(() => { vi.unstubAllEnvs(); });

  function fixture() {
    const id = randomUUID();
    fixtures.add(id);
    return id;
  }

  async function requestRecord(id: string) {
    return withDb(async (db) => (await db.select().from(chatRequests).where(eq(chatRequests.requestId, id)))[0]);
  }

  async function trackBudgetMarker() {
    const markers = await withDb((db) => db.select({ id: chatRequests.requestId }).from(chatRequests)
      .where(eq(chatRequests.processingStatus, "budget_rejected")));
    for (const marker of markers) fixtures.add(marker.id);
    return markers;
  }

  test("JST month changes at precisely 15:00 UTC", async () => {
    const { rows } = await withDb((db) => db.execute<{ before: string; boundary: string }>(sql`
      select ${japanYearMonth(sql`'2026-12-31T14:59:59.999Z'::timestamptz`)} as before,
        ${japanYearMonth(sql`'2026-12-31T15:00:00.000Z'::timestamptz`)} as boundary
    `));
    expect(rows[0]).toEqual({ before: "2026-12", boundary: "2027-01" });
  }, 30_000);

  test("separate connections cannot admit two concurrent requests; a temporary reservation is not monthly stop", async () => {
    vi.stubEnv("MONTHLY_API_BUDGET_USD", "0.21536");
    const ids = [fixture(), fixture()];
    const admitted = await Promise.allSettled(ids.map(reserve));
    const eligible = admitted.flatMap((result, index) =>
      result.status === "fulfilled" && result.value.kind === "admitted" ? [ids[index]] : []);
    expect(eligible).toHaveLength(1);
    expect(await budgetState()).toMatchObject({ stopped: false, temporarilyUnavailable: true });
    for (const result of admitted) {
      if (result.status === "fulfilled" && result.value.kind !== "admitted") expect(result.value.kind).toBe("busy");
    }
    const id = eligible[0];
    expect(await settle(id, 0n, { requestId: id, status: "success", userMessage: "こんにちは", assistantReply: "こんにちはもちゃー" }))
      .toMatchObject({ kind: "complete", budget: { stopped: false } });
    expect(await budgetState()).not.toHaveProperty("temporarilyUnavailable");
    expect(await requestRecord(id)).toMatchObject({ processingStatus: "completed", billingStatus: "released" });
  }, 90_000);

  test("lost leases have no settlement effects; expired reservations are estimated and latch an exhausted month", async () => {
    vi.stubEnv("MONTHLY_API_BUDGET_USD", "0.21536");
    const expired = fixture();
    const recent = fixture();
    expect(await reserve(expired)).toMatchObject({ kind: "admitted" });
    await withDb(async (db) => {
      await db.update(chatRequests).set({
        createdAt: sql`clock_timestamp() - interval '3 minutes'`,
        expiresAt: sql`clock_timestamp() - interval '2 minutes'`,
      }).where(eq(chatRequests.requestId, expired));
    });
    expect(await settle(expired, 0n, {
      requestId: expired, status: "success", userMessage: "おはよう", assistantReply: "おはようもちゃー",
    })).toEqual({ kind: "expired" });
    const blocked = await reserve(recent);
    const markers = await trackBudgetMarker();
    expect(blocked).toMatchObject({ kind: "blocked", budget: { stopped: true } });
    expect(markers).toHaveLength(1);
    expect(await reserve(recent)).toMatchObject({ kind: "blocked" });
    expect(await trackBudgetMarker()).toHaveLength(1);
    expect(await requestRecord(expired)).toMatchObject({ processingStatus: "expired", billingStatus: "estimated" });
    expect(await latestHistories()).toEqual([]);
  }, 90_000);

  test("a foreign duplicate history row rolls back its SAVEPOINT without abandoning billing", async () => {
    const id = fixture();
    expect(await reserve(id)).toMatchObject({ kind: "admitted" });
    const existing = { requestId: id, status: "success" as const, userMessage: "せんにゅう", assistantReply: "せんにゅうもちゃー" };
    await withDb(async (db) => { await db.insert(chatHistories).values(existing); });
    expect(await settle(id, 20_000n, { ...existing, userMessage: "新しい発言" })).toMatchObject({ kind: "complete" });
    expect(await requestRecord(id)).toMatchObject({
      processingStatus: "completed", billingStatus: "confirmed", actualAmount: "0.000020000",
    });
    expect(await latestHistories()).toMatchObject([{ requestId: id, userMessage: existing.userMessage }]);
  }, 90_000);

  test("mock chat, masked refusal, parent-only safety history, and physical history expiry", async () => {
    const id = fixture();
    const refused = fixture();
    const dependencies = { model: mockModel, reserve, settle, saveRejection };
    const input = { history: [], memories: [] };
    expect(await performChat(id, { ...input, message: "こんにちは" }, dependencies)).toMatchObject({ status: 200 });
    expect(await performChat(refused, { ...input, message: "こんにちは。連絡先は090-0000-1234。" }, dependencies))
      .toMatchObject({ status: 422 });
    expect(await latestHistories()).toMatchObject([{ requestId: id, status: "success" }]);
    expect(await parentHistories()).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: refused, status: "safety_rejected", userMessage: "こんにちは。[伏せ字]" }),
    ]));
    expect(await requestRecord(refused)).toBeUndefined();
    await withDb(async (db) => {
      await db.update(chatHistories).set({ createdAt: sql`clock_timestamp() - interval '31 days'` })
        .where(eq(chatHistories.requestId, refused));
    });
    expect(await parentHistories()).toMatchObject([{ requestId: id }]);
    expect(await cleanup()).toBe(true);
    const retained = await withDb((db) => db.select({ id: chatHistories.requestId }).from(chatHistories)
      .where(inArray(chatHistories.requestId, [id, refused])));
    expect(retained).toEqual([{ id }]);
  }, 90_000);

  test("daily cleanup preserves current, processing and unsettled requests", async () => {
    const [expired, processing, unsettled, current, oldHistory] = Array.from({ length: 5 }, fixture);
    const old = {
      yearMonth: japanYearMonth(sql`(clock_timestamp() - interval '35 days')`),
      reservedAmount: "0.21536",
    };
    await withDb((db) => db.insert(chatRequests).values([
      { ...old, requestId: expired, processingStatus: "expired", billingStatus: "estimated" },
      { ...old, requestId: processing, processingStatus: "processing", billingStatus: "reserved",
        createdAt: sql`clock_timestamp() - interval '2 days'`, expiresAt: sql`clock_timestamp() - interval '1 day'` },
      { ...old, requestId: unsettled, processingStatus: "failed", billingStatus: "reserved" },
      { ...old, requestId: current, yearMonth: japanYearMonth(sql`clock_timestamp()`),
        processingStatus: "budget_rejected", billingStatus: "released", reservedAmount: "0" },
    ]));
    await withDb((db) => db.insert(chatHistories).values({
      requestId: oldHistory, status: "failed", userMessage: "架空の発言",
      createdAt: sql`clock_timestamp() - interval '31 days'`,
    }));
    // Hold the ledger advisory lock on a separate connection to fail the requests-side cleanup.
    await withDb((db) => db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${0x4d4f4348}::bigint)`);
      expect(await cleanup()).toBe(false);
    }));
    expect(await withDb((db) => db.select().from(chatHistories).where(eq(chatHistories.requestId, oldHistory))))
      .toEqual([]);
    expect(await requestRecord(expired)).toMatchObject({ billingStatus: "estimated" });

    expect(await cleanup()).toBe(true);
    expect(await requestRecord(expired)).toBeUndefined();
    expect(await requestRecord(processing)).toMatchObject({ processingStatus: "processing", billingStatus: "reserved" });
    expect(await requestRecord(unsettled)).toMatchObject({ processingStatus: "failed", billingStatus: "reserved" });
    expect(await requestRecord(current)).toMatchObject({ processingStatus: "budget_rejected", billingStatus: "released" });
  }, 90_000);
});
