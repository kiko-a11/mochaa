import { expect, test, type Page } from "@playwright/test";
import { browserPasswords, loginAs, submitLogin } from "./credentials";

const budget = { yearMonth: "2026-12", stopped: false };

async function mockRoom(page: Page, stopped = false) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/chat/history", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/budget", (route) => route.fulfill({ json: { ...budget, stopped } }));
  await loginAs(page, "child");
}

test("routes according to the session role confirmed after login", async ({ page }) => {
  await page.route("**/api/parent/history", (route) => route.fulfill({
    json: [{
      date: "2026-12-10",
      entries: [{ requestId: "mock", createdAt: "2026-12-10T01:00:00Z", status: "safety_rejected",
        userMessage: null, assistantReply: null, rejectionReason: "phone" }],
    }],
  }));
  const denied = await page.request.get("/api/parent/history");
  expect(denied.status()).toBe(401);
  await page.goto("/room");
  await expect(page).toHaveURL(/\/login$/);
  await submitLogin(page, "child", browserPasswords.parent);
  await expect(page.getByText(/ログインできませんでした/)).toBeVisible();
  await submitLogin(page, "parent");
  await expect(page).toHaveURL(/\/parent\/history$/);
  await expect(page.getByRole("heading", { name: "会話履歴" })).toBeVisible();
  await expect(page.getByText("安全上の理由で拒否されました")).toBeVisible();
  expect((await page.request.get("/api/budget")).status()).toBe(403);
  await page.goto("/room");
  await expect(page).toHaveURL(/\/parent\/history$/);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/parent/history")).status()).toBe(401);
});

test("touch remains available when the budget stops chat", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await mockRoom(page, true);
  await expect(page.getByText(/2027年1月1日から/)).toBeVisible();
  const creatures = page.getByRole("button", { name: /をなでる/ });
  await expect(creatures).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.1; });
  await page.clock.fastForward(9_000);
  await expect(creatures).toHaveCount(1);
  await page.clock.fastForward(1_000);
  await expect(creatures).toHaveCount(2);
  await page.evaluate(() => { Math.random = () => 0.9; });
  await page.clock.fastForward(10_000);
  await expect(creatures).toHaveCount(2);
  await page.evaluate(() => { Math.random = () => 0.5; });
  await page.clock.fastForward(10_000);
  await expect(creatures).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "メッセージ" })).toHaveCount(0);
  await page.getByRole("button", { name: /もちゃー 1 をなでる/ }).click();
  await expect(page.locator(".creature-speech")).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByText("たてにして あそぼう！")).toBeVisible();
  await expect(page.getByRole("button", { name: /をなでる/ })).toHaveCount(0);
});

test("preserves the next draft, blocks IME-time submits and discards a safety refusal's input", async ({ page }) => {
  await mockRoom(page);
  await page.route("**/api/chat/history", (route) => route.fulfill({
    json: Array.from({ length: 8 }, (_, index) => ({
      requestId: String(index), status: "success", userMessage: "こんにちは", assistantReply: "こんにちはもちゃー",
    })),
  }));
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
  const chatLog = page.getByRole("log");
  await chatLog.evaluate((element) => { element.scrollTop = 0; });
  await send.click();
  await received;
  await expect.poll(() => chatLog.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  await input.fill("つぎのことば");
  await expect(send).toBeDisabled();
  release();
  await expect(page.getByText("固定のあんない")).toBeVisible();
  await expect(page.getByRole("log")).not.toContainText("架空の拒否入力");
  await expect(input).toHaveValue("つぎのことば");
  await expect(send).toBeEnabled();
});

test("hides the room when a session expires while the tab stays open", async ({ page }) => {
  await mockRoom(page);
  let expiresAt = "";
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { user: { role: "child" }, expires: expiresAt ||= new Date(Date.now() + 2500).toISOString() },
  }));
  await page.reload();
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

test("walks across the room and turns before leaving it", async ({ page }) => {
  await mockRoom(page);
  await page.evaluate(() => { Math.random = () => 0.01; });
  const creature = page.locator(".creature-place").first();
  await expect(creature).toBeVisible();
  const start = (await creature.boundingBox())!.x;
  await expect.poll(async () => (await creature.boundingBox())!.x).toBeLessThan(start - 35);
  await expect(creature.locator(".creature-face--right")).toBeVisible({ timeout: 8_000 });
  const room = (await page.locator(".play-room").boundingBox())!;
  const position = (await creature.boundingBox())!;
  expect(position.x).toBeGreaterThanOrEqual(room.x);
  expect(position.x + position.width).toBeLessThanOrEqual(room.x + room.width);
});

test("two creatures briefly stack during play", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 540 });
  await page.clock.install();
  await mockRoom(page);
  await expect(page.locator(".creature-slot")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.1; });
  await page.clock.fastForward(10_001);
  await expect(page.locator(".creature-slot")).toHaveCount(2);
  await page.clock.fastForward(3_001);
  await expect(page.locator('[data-stacking="top"]')).toBeVisible();
  await expect(page.locator('[data-stacking="base"] .creature-place').getByText("くしゅん！")).toHaveCount(1);
  await page.clock.fastForward(2_351);
  await expect(page.locator("[data-stacking]")).toHaveCount(0);
  await expect(page.locator(".creature-slot")).toHaveCount(2);
});


test("the upper creature stands facing forward before climbing down", async ({ page }) => {
  await page.clock.install();
  await mockRoom(page);
  await expect(page.locator(".creature-slot")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.1; });
  await page.clock.fastForward(10_001);
  await expect(page.locator(".creature-slot")).toHaveCount(2);
  await page.evaluate(() => { Math.random = () => 0.99; });
  await page.clock.fastForward(3_001);
  const upper = page.locator('[data-stacking="top"]');
  await expect(upper.locator(".creature-face--jump")).toBeVisible();
  await page.clock.fastForward(900);
  await expect(upper.locator(".creature-face--still")).toBeVisible();
  await page.clock.fastForward(1_550);
  await expect(upper.locator(".creature-face--still")).toBeVisible();
  await page.clock.fastForward(400);
  await expect(upper.locator(".creature-face--jump")).toBeVisible();
  await page.clock.fastForward(800);
  await expect(upper).toHaveCount(0);
});

test("a creature changes size briefly every 30 seconds", async ({ page }) => {
  await page.clock.install();
  await mockRoom(page);
  await expect(page.locator(".creature-slot")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.99; });
  await page.clock.fastForward(27_050);
  await page.clock.fastForward(2_300);
  await page.clock.fastForward(350);
  await expect(page.locator("[data-resizing]")).toHaveCount(0);
  await page.clock.fastForward(1_001);
  await expect(page.locator('[data-resizing="shrink"]')).toBeVisible();
  await expect(page.locator("[data-hideout]")).toHaveCount(0);
  await page.clock.fastForward(1_851);
  await expect(page.locator("[data-resizing]")).toHaveCount(0);
});

test("creatures nap independently, hide together and scatter when found", async ({ page }) => {
  await page.clock.install();
  await mockRoom(page);
  await expect(page.locator(".creature-slot")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.99; });
  await page.clock.fastForward(2_100);
  await expect(page.locator(".creature-face--nap")).toBeVisible();
  await page.evaluate(() => { Math.random = () => 0.1; });
  await page.clock.fastForward(8_000);
  await expect(page.locator(".creature-slot")).toHaveCount(2);
  await page.evaluate(() => { Math.random = () => 0.99; });
  for (const elapsed of [3_100, 3_600, 5_500, 3_600, 1_250, 2_750]) {
    await page.clock.fastForward(elapsed);
  }
  await page.getByRole("button", { name: "もちゃー 1 をなでる" }).press("Enter");
  await expect(page.locator("[data-playing]")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => 0.1; });
  await page.clock.fastForward(350);
  await page.evaluate(() => { Math.random = () => 0.99; });
  await expect(page.locator("[data-hideout]")).toHaveCount(0);
  await page.clock.fastForward(1_850);
  await page.clock.fastForward(180);
  await expect(page.locator('[data-hideout="gathering"]')).toHaveCount(2);
  await expect(page.locator(".creature-button--hidden")).toHaveCount(0);
  await page.clock.fastForward(550);
  const hidden = page.getByRole("button", { name: "かくれているもちゃーを見つける" });
  await expect(hidden).toHaveCount(2);
  const cushion = page.getByRole("button", { name: /クッションをタップ/ });
  await cushion.click();
  await expect(page.getByText("みつかっちゃった！")).toBeVisible();
  await expect(hidden).toHaveCount(0);
  await expect(page.locator('[data-hideout="scattering"] .creature-face--jump')).toHaveCount(2);
  await page.clock.fastForward(701);
  await expect(page.locator("[data-hideout]")).toHaveCount(0);
});


test("population commands are local and every creature responds within the limits", async ({ page }) => {
  await mockRoom(page);
  await page.evaluate(() => { Math.random = () => .9; });
  let chatCalls = 0;
  await page.route("**/api/chat", (route) => {
    chatCalls++;
    return route.abort();
  });
  const creatures = page.locator(".creature-slot");
  const textbox = page.getByRole("textbox", { name: "メッセージ" });
  async function command(text: string) {
    await textbox.fill(text);
    await page.getByRole("button", { name: "送信" }).click();
  }

  await command("へって");
  await expect(page.getByText("もちゃ？", { exact: true })).toHaveCount(1);
  await expect(creatures).toHaveCount(1);
  for (let count = 1; count < 5; count++) {
    await command(count % 2 ? "ふえて" : "増えて");
    await expect(page.getByText("もちゃっ！", { exact: true })).toHaveCount(count);
    await expect(creatures).toHaveCount(count + 1);
  }
  await command("増えて");
  await expect(page.getByText("もちゃ？", { exact: true })).toHaveCount(5);
  await expect(creatures).toHaveCount(5);
  await command("減って");
  await expect(page.getByText("もちゃっ！", { exact: true })).toHaveCount(5);
  await expect(creatures).toHaveCount(4);
  await command("ぽーず");
  await expect(page.locator('[data-scene="pose"]')).toHaveCount(0);
  await command("ふえて");
  await expect(creatures).toHaveCount(5);
  await command("ポーズして");
  await expect(page.locator('[data-scene="pose"] .pose-sparkle')).toHaveCount(5);
  expect(chatCalls).toBe(0);
});


test("petting attracts a friend and three quick taps tickle a creature", async ({ page }) => {
  await mockRoom(page);
  await page.getByRole("textbox", { name: "メッセージ" }).fill("ふえて");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page.locator(".creature-slot")).toHaveCount(2);
  const creature = page.getByRole("button", { name: "もちゃー 1 をなでる" });
  await expect(creature).toBeVisible();
  const rect = await creature.boundingBox();
  if (!rect) throw new Error("Creature not visible");
  await page.mouse.move(rect.x + rect.width * .3, rect.y + rect.height * .5);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .75, rect.y + rect.height * .5, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText("なでなで うれしい！")).toBeVisible();
  await expect(page.locator('[data-creature-id="2"][data-scene="join"]')).toHaveCount(1);
  const current = await creature.boundingBox();
  if (!current) throw new Error("Creature not visible");
  await page.mouse.click(current.x + current.width / 2, current.y + current.height / 2, { clickCount: 3 });
  await expect(page.getByText("きゃははっ！")).toBeVisible();
});


async function startGroupPlay(page: Page, selection: number) {
  await page.clock.install();
  await mockRoom(page);
  await page.evaluate(() => { Math.random = () => .99; });
  await page.getByRole("textbox", { name: "メッセージ" }).fill("ふえて");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page.getByText("もちゃっ！", { exact: true })).toHaveCount(1);
  await page.clock.fastForward(750);
  await expect(page.locator(".creature-slot")).toHaveCount(2);
  await page.clock.fastForward(3_100);
  await expect(page.locator('[data-stacking="top"]')).toHaveCount(1);
  await page.evaluate((value) => { Math.random = () => value; }, selection);
  await page.clock.fastForward(2_050);
  await expect(page.locator("[data-scene]")).toHaveCount(0);
  await page.clock.fastForward(1_450);
  await expect(page.locator("[data-stacking]")).toHaveCount(0);
  await page.clock.fastForward(300);
}

test("nuzzling changes the approach face to a wink and shows a cue", async ({ page }) => {
  await startGroupPlay(page, .03);
  const friends = page.locator('[data-scene="nuzzle"]');
  await expect(friends).toHaveCount(2);
  await expect(friends.locator(".creature-face--wink")).toHaveCount(0);
  await page.clock.fastForward(610);
  await expect(friends.locator(".creature-face--wink")).toHaveCount(2);
  await expect(friends.getByText("すりすり〜")).toBeVisible();
});

test("all creatures turn their backs to watch a bird at the window", async ({ page }) => {
  await startGroupPlay(page, .9);
  await expect(page.locator(".garden-window .garden-bird")).toHaveCount(1);
  await page.clock.fastForward(610);
  await expect(page.locator('[data-scene="bird"] .creature-face--back')).toHaveCount(2);
});


test("a single creature can watch the bird at the window", async ({ page }) => {
  await page.clock.install();
  await mockRoom(page);
  await expect(page.locator(".creature-slot")).toHaveCount(1);
  await page.evaluate(() => { Math.random = () => .9; });
  await page.clock.fastForward(26_500);
  await page.evaluate(() => { Math.random = () => .2; });
  await page.clock.fastForward(600);
  await expect(page.locator(".garden-window .garden-bird")).toHaveCount(1);
  await page.clock.fastForward(610);
  await expect(page.locator('[data-scene="bird"] .creature-face--back')).toHaveCount(1);
});
