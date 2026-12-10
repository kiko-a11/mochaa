type ServerEvent =
  | "history_write_failed" | "usage_over_reservation" | "billing_finalize_failed"
  | "memory_repaired" | "memory_update_rejected" | "cleanup_histories_failed" | "cleanup_requests_failed";

export function audit(event: ServerEvent, requestId?: string): void {
  console.info(JSON.stringify({ event, requestId }));
}
