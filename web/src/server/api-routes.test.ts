// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST as sendChat } from "../app/api/chat/route";
import { GET as childHistory } from "../app/api/chat/history/route";
import { GET as parentHistory, DELETE as clearParentHistory } from "../app/api/parent/history/route";
import { GET as budget } from "../app/api/budget/route";
import { POST as reportLog } from "../app/api/logs/route";
import type { Role } from "../shared/api-contract";
import * as ledger from "./ledger";

const access = vi.hoisted(() => vi.fn<() => Promise<Role | null>>());
vi.mock("./auth", () => ({ authenticatedRole: access }));
vi.mock("./ledger", () => ({
  budgetState: vi.fn(), latestHistories: vi.fn(), parentHistories: vi.fn(), clearHistories: vi.fn(),
  reserve: vi.fn(), saveRejection: vi.fn(), settle: vi.fn(),
}));

const budgetState = { yearMonth: "2026-12", stopped: false };
const origin = "http://localhost";

function post(path: string, body: unknown) {
  return new Request(origin + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CLAUDE_MODE", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("unauthenticated callers cannot read and wrong roles cannot cross history boundaries", async () => {
  access.mockResolvedValueOnce(null).mockResolvedValueOnce("child").mockResolvedValueOnce("parent");
  expect((await childHistory()).status).toBe(401);
  expect((await parentHistory(new Request(origin + "/api/parent/history"))).status).toBe(403);
  expect((await childHistory()).status).toBe(403);
  expect(ledger.latestHistories).not.toHaveBeenCalled();
  expect(ledger.parentHistories).not.toHaveBeenCalled();
});

test("chat route invokes the deterministic model with authoritative hold and settlement", async () => {
  access.mockResolvedValue("child");
  vi.mocked(ledger.reserve).mockResolvedValue({ kind: "admitted", budget: budgetState });
  vi.mocked(ledger.settle).mockResolvedValue({ kind: "complete", budget: budgetState });
  const response = await sendChat(post("/api/chat", { message: "こんにちは", history: [], memories: [] }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toMatchObject({ reply: expect.any(String), memoryUpdates: [], budget: budgetState });
  expect(ledger.reserve).toHaveBeenCalledWith(body.requestId);
  expect(ledger.settle).toHaveBeenCalledWith(body.requestId, 0n, expect.objectContaining({ status: "success" }));
});

test("budget temporary stop is returned unchanged; invalid chat/log payloads touch no DB", async () => {
  access.mockResolvedValue("child");
  vi.mocked(ledger.budgetState).mockResolvedValue({ ...budgetState, temporarilyUnavailable: true });
  expect(await (await budget()).json()).toEqual({ ...budgetState, temporarilyUnavailable: true });
  expect((await sendChat(post("/api/chat", { message: " ", history: [], memories: [] }))).status).toBe(400);
  expect((await reportLog(post("/api/logs", { requestId: "wrong", text: "untrusted" }))).status).toBe(400);
  expect(ledger.reserve).not.toHaveBeenCalled();
});

const chat = { message: "りんごがすき", history: [], memories: [] };

test.each(["unexpected", "", "live"])("rejects Claude configuration %j without reserving or contacting Claude", async (mode) => {
  access.mockResolvedValue("child");
  vi.stubEnv("CLAUDE_MODE", mode);
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const response = await sendChat(post("/api/chat", chat));
  expect(response.status).toBe(500);
  const { requestId } = await response.json();
  expect(log.mock.calls).toEqual([[JSON.stringify({ event: "claude_configuration_error", requestId })]]);
  expect(ledger.reserve).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("explicit mock mode ignores the key and never contacts Claude", async () => {
  access.mockResolvedValue("child");
  vi.stubEnv("CLAUDE_MODE", "mock");
  vi.stubEnv("ANTHROPIC_API_KEY", "fictional-key");
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(ledger.reserve).mockResolvedValue({ kind: "admitted", budget: budgetState });
  vi.mocked(ledger.settle).mockResolvedValue({ kind: "complete", budget: budgetState });
  expect((await sendChat(post("/api/chat", chat))).status).toBe(200);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("live mode calls the existing transport once, only after admission", async () => {
  access.mockResolvedValue("child");
  vi.stubEnv("CLAUDE_MODE", "live");
  vi.stubEnv("ANTHROPIC_API_KEY", "fictional-key");
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20 },
    content: [{ type: "text", text: JSON.stringify({ reply: "りんご、いいねもちゃー！", memoryUpdates: [] }) }],
  }));
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(ledger.reserve)
    .mockResolvedValueOnce({ kind: "blocked", budget: { ...budgetState, stopped: true } })
    .mockRejectedValueOnce(new Error("fixture reservation failure"))
    .mockResolvedValueOnce({ kind: "admitted", budget: budgetState });
  vi.mocked(ledger.settle).mockResolvedValue({ kind: "complete", budget: budgetState });

  expect((await sendChat(post("/api/chat", chat))).status).toBe(429);
  expect((await sendChat(post("/api/chat", chat))).status).toBe(503);
  expect(fetchMock).not.toHaveBeenCalled();
  expect((await sendChat(post("/api/chat", chat))).status).toBe(200);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(vi.mocked(ledger.reserve).mock.invocationCallOrder[2]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]);
  expect(ledger.settle).toHaveBeenCalledWith(expect.any(String), 200_000n, expect.objectContaining({ status: "success" }));
});

test("history deletion requires the parent role and same origin, and waits for active chat", async () => {
  function remove(requestOrigin = origin) {
    return clearParentHistory(new Request(origin + "/api/parent/history", {
      method: "DELETE", headers: { origin: requestOrigin },
    }));
  }
  access.mockResolvedValueOnce(null).mockResolvedValueOnce("child").mockResolvedValue("parent");
  expect((await remove()).status).toBe(401);
  expect((await remove()).status).toBe(403);
  expect((await remove("https://example.test")).status).toBe(403);
  expect(ledger.clearHistories).not.toHaveBeenCalled();
  vi.mocked(ledger.clearHistories).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await remove()).status).toBe(409);
  expect((await remove()).status).toBe(204);
});
