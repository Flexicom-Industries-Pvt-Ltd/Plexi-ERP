"use client";

export interface ClientSessionUser {
  id?: string;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  permissions?: any[];
  canUploadPhoto?: boolean;
  canCapturePhoto?: boolean;
  canUnlockTimeSlots?: boolean;
}

export interface ClientSessionData {
  user?: ClientSessionUser;
}

const CLIENT_SESSION_TTL_MS = 60_000;

let cachedSession: ClientSessionData | null = null;
let cachedAt = 0;
let inflightSessionPromise: Promise<ClientSessionData | null> | null = null;

/**
 * Deduplicated client `/api/auth/session` fetcher (60s memory cache + single-flight promise).
 * Prevents every mounted hook/component (useProductionRealtime, RBAC gates) from
 * firing redundant auth/DB roundtrips on every tab switch or page render.
 */
export async function getClientSession(forceRefresh = false): Promise<ClientSessionData | null> {
  if (typeof window === "undefined") return null;

  const now = Date.now();
  if (!forceRefresh && cachedSession && now - cachedAt < CLIENT_SESSION_TTL_MS) {
    return cachedSession;
  }

  if (inflightSessionPromise) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = fetch("/api/auth/session", { credentials: "same-origin" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: ClientSessionData | null) => {
      if (data?.user) {
        cachedSession = data;
        cachedAt = Date.now();
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightSessionPromise = null;
    });

  return inflightSessionPromise;
}

export function clearClientSessionCache(): void {
  cachedSession = null;
  cachedAt = 0;
}
