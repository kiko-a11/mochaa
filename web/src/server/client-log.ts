import type { ClientLog } from "../shared/api-contract";
import { record } from "./memory";

export function clientLog(value: unknown): ClientLog | null {
  if (!record(value) || Object.keys(value).length !== 3 || typeof value.requestId !== "string"
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value.requestId)) {
    return null;
  }
  const { requestId, event, code } = value;
  if (event === "memory_update_skipped" && code === "MEMORY_CHANGED") return { requestId, event, code };
  if (event === "memory_write_failed" && code === "LOCAL_STORAGE_FAILURE") return { requestId, event, code };
  return null;
}
