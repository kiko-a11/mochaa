import type { ApiErrorCode, Role } from "../shared/api-contract";
import { authenticatedRole } from "./auth";

const maxJsonBytes = 32_768;

export async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    || +(request.headers.get("content-length") ?? "0") > maxJsonBytes || !request.body) {
    throw new Error("invalid request");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxJsonBytes) {
        await reader.cancel();
        throw new Error("invalid request");
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}

const responseHeaders = { "Cache-Control": "private, no-store" };

export function json<T>(value: T, status = 200): Response {
  return Response.json(value, { status, headers: responseHeaders });
}

export function empty(): Response {
  return new Response(null, { status: 204, headers: responseHeaders });
}

export function apiError(requestId: string, status: number, code: ApiErrorCode): Response {
  return json({ requestId, code }, status);
}

export async function checkAccess(requestId: string, allowed?: Role): Promise<Response | null> {
  try {
    const role = await authenticatedRole();
    if (!role) return apiError(requestId, 401, "UNAUTHENTICATED");
    if (allowed && role !== allowed) return apiError(requestId, 403, "FORBIDDEN");
    return null;
  } catch {
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
}
