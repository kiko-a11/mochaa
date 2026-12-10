import { Pool } from "@neondatabase/serverless";
import { expect, test } from "@playwright/test";
import { verifiedDevelopmentDatabase } from "../scripts/dev-database.mjs";
import { loginAs } from "./credentials";

const dummyPhone = "090-0000-0000";
const requestCounts = `select
  (select count(*)::int from public.chat_requests) as request_count,
  (select count(*)::int from public.chat_histories) as history_count,
  (select count(*)::int from public.chat_requests
    where processing_status = 'completed' and billing_status = 'released'
      and reserved_amount = 0.21536 and actual_amount is null) as settled_count`;

async function ledgerCounts() {
  const pool = new Pool({ connectionString: verifiedDevelopmentDatabase() });
  try {
    const result = await pool.query<{ request_count: number; history_count: number; settled_count: number }>(requestCounts);
    return result.rows[0];
  } catch {
    throw new Error("Browser E2E requires the migrated, disposable development database");
  } finally {
    await pool.end();
  }
}

async function clearFixtures(ids: string[]) {
  if (!ids.length) return;
  const pool = new Pool({ connectionString: verifiedDevelopmentDatabase() });
  try {
    // One postgres statement makes both deletes atomic and targets only observed test responses.
    await pool.query(`with deleted_history as (
      delete from public.chat_histories where request_id = any($1::uuid[])
    )
    delete from public.chat_requests where request_id = any($1::uuid[])`, [ids]);
  } catch {
    throw new Error("Could not remove the browser E2E request fixtures from the development database");
  } finally {
    await pool.end();
  }
}

test("child and guardian flow through Auth.js and the Neon-backed routes with the server model mock", async ({ page, browser, baseURL }) => {
  const before = await ledgerCounts();
  if (before.request_count !== 0 || before.history_count !== 0) {
    throw new Error("Browser E2E requires empty application tables in a disposable database");
  }

  const fixtureIds: string[] = [];
  async function recordFixture(response: Awaited<ReturnType<typeof page.waitForResponse>>) {
    const body = await response.json().catch(() => null);
    if (typeof body?.requestId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.requestId)) {
      fixtureIds.push(body.requestId);
    }
    return response.status();
  }

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "child");
    const input = page.getByRole("textbox", { name: "メッセージ" });
    const send = page.getByRole("button", { name: "送信" });
    const timeline = page.getByRole("log");

    await expect(input).toBeVisible();
    await page.evaluate(() => localStorage.setItem("mochaa.long-term-memory", "{"));
    await input.fill("きょうは おえかきをしたよ！");
    const chatResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/chat");
    await send.click();
    expect(await recordFixture(await chatResponse)).toBe(200);
    await expect(timeline).toContainText("おはなししてくれてありがとうもちゃー！");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("mochaa.long-term-memory"))).toBe("[]");

    await input.fill(`でんわは ${dummyPhone} だよ。えを かいたよ。`);
    const refusalResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/chat");
    await send.click();
    expect(await recordFixture(await refusalResponse)).toBe(422);
    await expect(input).toHaveValue("");
    await expect(timeline).not.toContainText(dummyPhone);
    expect((await page.request.get("/api/parent/history")).status()).toBe(403);

    await page.reload();
    await expect(timeline).toContainText("きょうは おえかきをしたよ！");
    await expect(timeline).not.toContainText("えを かいたよ。");

    const guardian = await browser.newContext({ baseURL });
    try {
      const parentPage = await guardian.newPage();
      await loginAs(parentPage, "parent");
      await expect(parentPage.getByText("安全上の理由で拒否されました")).toBeVisible();
      await expect(parentPage.getByText(/電話番号/)).toBeVisible();
      await expect(parentPage.getByText(/\[伏せ字\]/)).toBeVisible();
      await expect(parentPage.locator("main")).not.toContainText(dummyPhone);
      await expect(parentPage.getByText(/きょうは おえかきをしたよ！/)).toBeVisible();
    } finally {
      await guardian.close();
    }

    expect(await ledgerCounts()).toEqual({ request_count: 1, history_count: 2, settled_count: 1 });
  } finally {
    await clearFixtures(fixtureIds);
  }
});
