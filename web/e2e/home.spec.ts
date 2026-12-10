import { expect, test, type Page } from "@playwright/test";
import type { Role } from "../src/shared/api-contract";

const budget = { yearMonth: "2026-12", stopped: false };

async function mockSession(page: Page, initialRole: Role | null, expiration?: () => string) {
  let role = initialRole;
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: role ? { user: { role }, expires: expiration?.() ?? "2099-01-01T00:00:00.000Z" } : null,
  }));
  await page.route("**/api/auth/providers", (route) => route.fulfill({
    json: { credentials: { id: "credentials", type: "credentials" } },
  }));
  await page.route("**/api/auth/csrf", (route) => route.fulfill({ json: { csrfToken: "mock" } }));
  await page.route(/\/api\/auth\/callback\/credentials(?:\?.*)?$/, async (route) => {
    const input = new URLSearchParams(route.request().postData() ?? "");
    role = input.get("password") === "sample" ? "parent" : null;
    await route.fulfill({ json: { url: new URL(role ? "/" : "/login?error=CredentialsSignin", route.request().url()).href } });
  });
}

async function mockRoom(page: Page, stopped = false, expiration?: () => string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page, "child", expiration);
  await page.route("**/api/chat/history", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/budget", (route) => route.fulfill({ json: { ...budget, stopped } }));
}

test("routes according to the session role confirmed after login", async ({ page }) => {
  await mockSession(page, null);
  await page.route("**/api/parent/history", (route) => route.fulfill({
    json: [{
      date: "2026-12-10",
      entries: [{ requestId: "mock", createdAt: "2026-12-10T01:00:00Z", status: "safety_rejected",
        userMessage: null, assistantReply: null, rejectionReason: "phone" }],
    }],
  }));
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("radio", { name: "子ども" }).check();
  await page.getByLabel("パスワード").fill("sample");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/parent\/history$/);
  await expect(page.getByRole("heading", { name: "会話履歴" })).toBeVisible();
  await expect(page.getByText("安全上の理由で拒否されました")).toBeVisible();
});

test("touch remains available when the budget stops chat", async ({ page }) => {
  await mockRoom(page, true);
  await page.goto("/room");
  await expect(page.getByText(/2027年1月1日から/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "メッセージ" })).toHaveCount(0);
  await page.getByRole("button", { name: /もちゃー 1 をなでる/ }).click();
  await expect(page.locator(".creature-speech")).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByText("たてにして あそぼう！")).toBeVisible();
  await expect(page.getByRole("button", { name: /をなでる/ })).toHaveCount(0);
});

test("preserves the next draft, blocks IME-time submits and discards a safety refusal's input", async ({ page }) => {
  await mockRoom(page);
  let requested!: () => void;
  const received = new Promise<void>((resolve) => { requested = resolve; });
  let release!: () => void;
  const gated = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  await page.route("**/api/chat", async (route) => {
    calls += 1;
    requested();
    await gated;
    await route.fulfill({ status: 422, json: { requestId: "mock", code: "SAFETY_REJECTED", reply: "固定のあんない" } });
  });
  await page.goto("/room");
  const input = page.getByRole("textbox", { name: "メッセージ" });
  const send = page.getByRole("button", { name: "送信" });
  await input.fill("架空の拒否入力");
  await input.dispatchEvent("compositionstart");
  await send.click();
  await expect(input).toHaveValue("架空の拒否入力");
  expect(calls).toBe(0);
  await input.dispatchEvent("compositionend");
  await send.click();
  await received;
  await input.fill("つぎのことば");
  await expect(send).toBeDisabled();
  release();
  await expect(page.getByText("固定のあんない")).toBeVisible();
  await expect(page.getByRole("log")).not.toContainText("架空の拒否入力");
  await expect(input).toHaveValue("つぎのことば");
  await expect(send).toBeEnabled();
});

test("hides the room when a session expires while the tab stays open", async ({ page }) => {
  let expiresAt = "";
  await mockRoom(page, false, () => expiresAt ||= new Date(Date.now() + 2500).toISOString());
  await page.goto("/room");
  await expect(page.getByRole("heading", { name: "もちゃーのお部屋" })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "もちゃーのお部屋" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "もちゃー", exact: true })).toBeVisible();
});

test("cancels a delayed response when disconnecting without resending", async ({ page }) => {
  await mockRoom(page);
  let requested!: () => void;
  const received = new Promise<void>((resolve) => { requested = resolve; });
  let release!: () => void;
  const gated = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  await page.route("**/api/chat", async (route) => {
    calls += 1;
    requested();
    await gated;
    await route.fulfill({ json: {
      requestId: "mock", reply: "おくれた返答", budget,
      memoryUpdates: [{ op: "add", id: 1, category: "preference", value: "りんご" }],
    } });
  });
  await page.goto("/room");
  const input = page.getByRole("textbox", { name: "メッセージ" });
  await input.fill("こんにちは");
  await page.getByRole("button", { name: "送信" }).click();
  await received;
  await page.evaluate(() => dispatchEvent(new Event("offline")));
  release();
  await expect(page.getByText("おへんじできなかったもちゃー。")).toBeVisible();
  await expect(input).toBeDisabled();
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(input).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem("mochaa.long-term-memory"))).toBeNull();
  await expect(page.getByText("おくれた返答")).toHaveCount(0);
  expect(calls).toBe(1);
});
