// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import { POST as sendChat } from "../app/api/chat/route";
import { GET as childHistory } from "../app/api/chat/history/route";
import { GET as parentHistory } from "../app/api/parent/history/route";
import { GET as budget } from "../app/api/budget/route";
import { POST as reportLog } from "../app/api/logs/route";
import type { Role } from "../shared/api-contract";
import * as ledger from "./ledger";

const access = vi.hoisted(() => vi.fn<() => Promise<Role | null>>());
vi.mock("./auth", () => ({ authenticatedRole: access }));
vi.mock("./ledger", () => ({
  budgetState: vi.fn(), latestHistories: vi.fn(), parentHistories: vi.fn(),
  reserve: vi.fn(), saveRejection: vi.fn(), settle: vi.fn(),
}));

const budgetState = { yearMonth: "2026-12", stopped: false };
const origin = "http://localhost";

function post(path: string, body: unknown) {
  return new Request(origin + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => { vi.resetAllMocks(); });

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
