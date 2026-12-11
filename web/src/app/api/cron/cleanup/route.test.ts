// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import { GET } from "./route";
import { cleanup } from "../../../../server/ledger";

vi.mock("../../../../server/auth", () => ({ authenticatedRole: vi.fn() }));
vi.mock("../../../../server/ledger", () => ({ cleanup: vi.fn() }));

const testSecret = "fictional-cron-secret";

function request(authorization?: string) {
  return new Request("https://example.test/api/cron/cleanup", {
    headers: authorization ? { authorization } : {},
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

test("fails closed before cleanup when the cron secret is missing, short or incorrect", async () => {
  vi.stubEnv("CRON_SECRET", undefined);
  expect((await GET(request(`Bearer ${testSecret}`))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "short");
  expect((await GET(request("Bearer short"))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", testSecret);
  expect((await GET(request())).status).toBe(401);
  expect((await GET(request("Bearer fictional-cron-secrex"))).status).toBe(401);
  expect(cleanup).not.toHaveBeenCalled();
});

test("returns 204 after a successful cleanup and 500 after a partial failure", async () => {
  vi.stubEnv("CRON_SECRET", testSecret);
  vi.mocked(cleanup).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect((await GET(request(`Bearer ${testSecret}`))).status).toBe(204);
  expect((await GET(request(`Bearer ${testSecret}`))).status).toBe(500);
});
