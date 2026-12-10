/**
 * Safe client-side helpers for consuming Plexi-ERP API responses
 * (handles both unwrapped `apiSuccess(data)` payloads and `{ success, data }` envelopes).
 */
export function unwrapApiData<T>(json: unknown): T | null {
  if (!json || typeof json !== "object") return null;
  const obj = json as Record<string, unknown>;
  if ("data" in obj && obj.data !== undefined && ("success" in obj || "meta" in obj)) {
    return obj.data as T;
  }
  if ("error" in obj && !("data" in obj)) {
    return null;
  }
  return obj as T;
}

export function extractApiError(json: unknown, fallback: string): string {
  if (!json || typeof json !== "object") return fallback;
  const obj = json as Record<string, unknown>;
  if (typeof obj.error === "string" && obj.error.trim()) {
    return obj.error;
  }
  if (obj.error && typeof obj.error === "object") {
    const nested = (obj.error as Record<string, unknown>).message;
    if (typeof nested === "string" && nested.trim()) return nested;
  }
  if (typeof obj.message === "string" && obj.message.trim()) {
    return obj.message;
  }
  return fallback;
}

export function extractApiErrorCode(json: unknown): string | undefined {
  if (!json || typeof json !== "object") return undefined;
  const obj = json as Record<string, unknown>;
  if (obj.details && typeof obj.details === "object") {
    const code = (obj.details as Record<string, unknown>).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}
