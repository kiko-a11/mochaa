import { expect, test } from "vitest";
import { clientLog } from "./client-log";
import { groupedHistory, roomHistory, validDate } from "./history";

const record = {
  requestId: "00000000-0000-4000-8000-000000000001",
  status: "success" as const,
  userMessage: "おはよう",
  assistantReply: "おはようもちゃー",
  rejectionReason: null,
  createdAt: new Date("2026-12-09T14:59:00Z"),
};
const rejected = {
  ...record, status: "safety_rejected" as const, userMessage: null, assistantReply: null,
  rejectionReason: "phone", createdAt: new Date("2026-12-09T15:00:00Z"),
};

test("parent history groups by JST date, and room history cannot project rejections", () => {
  expect(groupedHistory([record, rejected])).toMatchObject([
    { date: "2026-12-09", entries: [{ status: "success" }] },
    { date: "2026-12-10", entries: [{ status: "safety_rejected", rejectionReason: "phone" }] },
  ]);
  expect(roomHistory([rejected, record])).toEqual([{
    requestId: record.requestId,
    status: "success",
    createdAt: record.createdAt.toISOString(),
    userMessage: record.userMessage,
    assistantReply: record.assistantReply,
  }]);
  expect(validDate("2026-02-29")).toBe(false);
  expect(validDate("2028-02-29")).toBe(true);
});

test("room history stops at the fifth success or the 30 most recent rows", () => {
  const failed = { ...record, status: "failed" as const, assistantReply: null };
  expect(roomHistory([failed, record, record, record, record, record, failed])).toHaveLength(6);
  expect(roomHistory(Array.from({ length: 35 }, () => failed))).toHaveLength(30);
});

test("client logging only accepts exact pairs and a UUID, and rejects any user fields", () => {
  const valid = { requestId: record.requestId, event: "memory_update_skipped", code: "MEMORY_CHANGED" };
  expect(clientLog(valid)).toEqual(valid);
  expect(clientLog({ ...valid, conversation: "text" })).toBeNull();
  expect(clientLog({ ...valid, code: "LOCAL_STORAGE_FAILURE" })).toBeNull();
  expect(clientLog({ ...valid, requestId: "a token" })).toBeNull();
});
