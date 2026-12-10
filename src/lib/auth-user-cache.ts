import { db } from "@/lib/db";
import { isActiveRbacModule } from "@/lib/rbac-modules";

export interface CachedPermission {
  module: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

export interface CachedAuthRole {
  id: string;
  name: string;
  canUploadPhoto: boolean;
  canCapturePhoto: boolean;
  canUnlockTimeSlots: boolean;
  permissions: CachedPermission[];
}

export interface CachedAuthUser {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  isActive: boolean;
  roleId: string | null;
  role: CachedAuthRole | null;
}

export const AUTH_USER_CACHE_TTL_MS = 15_000;
const MAX_AUTH_USER_CACHE_ENTRIES = 500;

interface CacheEntry {
  user: CachedAuthUser | null;
  expiresAt: number;
}

const authUserCache = new Map<string, CacheEntry>();
const inflightAuthQueries = new Map<string, Promise<CachedAuthUser | null>>();

function getCacheKey(identifier: { id?: string | null; email?: string | null }): string | null {
  if (identifier.id) return `id:${identifier.id}`;
  if (identifier.email) return `email:${identifier.email.toLowerCase()}`;
  return null;
}

function setBoundedEntry(key: string, entry: CacheEntry) {
  if (authUserCache.size >= MAX_AUTH_USER_CACHE_ENTRIES && !authUserCache.has(key)) {
    const oldestKey = authUserCache.keys().next().value;
    if (oldestKey) authUserCache.delete(oldestKey);
  }
  authUserCache.set(key, entry);
}

/**
 * Resolves the authenticated user and RBAC permissions with:
 * 1) Single-flight deduplication so parallel requests share one DB roundtrip.
 * 2) Bounded 15s container TTL cache to avoid repeated Neon roundtrips across
 *    Next.js middleware, layout SSR, page RBAC checks, and API routes.
 * 3) Fail-closed error handling: transient DB failures are never cached.
 */
export async function getCachedAuthUser(
  identifier: { id?: string | null; email?: string | null },
  options?: { bypassCache?: boolean }
): Promise<CachedAuthUser | null> {
  const key = getCacheKey(identifier);
  if (!key) return null;

  const now = Date.now();
  if (!options?.bypassCache) {
    const cached = authUserCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.user;
    }
  }

  const existingInflight = inflightAuthQueries.get(key);
  if (existingInflight) {
    return existingInflight;
  }

  const queryPromise = (async (): Promise<CachedAuthUser | null> => {
    try {
      const whereClause =
        identifier.id && identifier.email
          ? { OR: [{ id: identifier.id }, { email: identifier.email }] }
          : identifier.id
          ? { id: identifier.id }
          : { email: identifier.email as string };

      const user = await db.user.findFirst({
        where: whereClause,
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          isActive: true,
          roleId: true,
          role: {
            select: {
              id: true,
              name: true,
              canUploadPhoto: true,
              canCapturePhoto: true,
              canUnlockTimeSlots: true,
              permissions: {
                select: {
                  module: true,
                  canRead: true,
                  canCreate: true,
                  canUpdate: true,
                  canDelete: true,
                },
              },
            },
          },
        },
      });

      const normalized: CachedAuthUser | null = user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            image: user.image,
            isActive: Boolean(user.isActive),
            roleId: user.roleId ?? null,
            role: user.role
              ? {
                  id: user.role.id,
                  name: user.role.name,
                  canUploadPhoto: Boolean(user.role.canUploadPhoto),
                  canCapturePhoto:
                    user.role.canCapturePhoto !== undefined
                      ? Boolean(user.role.canCapturePhoto)
                      : true,
                  canUnlockTimeSlots: Boolean(user.role.canUnlockTimeSlots),
                  permissions: (user.role.permissions || [])
                    .filter((p) => isActiveRbacModule(String(p.module)))
                    .map((p) => ({
                      module: String(p.module),
                      canRead: Boolean(p.canRead),
                      canCreate: Boolean(p.canCreate),
                      canUpdate: Boolean(p.canUpdate),
                      canDelete: Boolean(p.canDelete),
                    })),
                }
              : null,
          }
        : null;

      const expiresAt = Date.now() + AUTH_USER_CACHE_TTL_MS;
      if (normalized) {
        setBoundedEntry(`id:${normalized.id}`, { user: normalized, expiresAt });
        if (normalized.email) {
          setBoundedEntry(`email:${normalized.email.toLowerCase()}`, {
            user: normalized,
            expiresAt,
          });
        }
      } else {
        setBoundedEntry(key, { user: null, expiresAt });
      }

      return normalized;
    } catch (error) {
      console.error("[AuthUserCache] Database lookup failed (failing closed):", error);
      authUserCache.delete(key);
      return null;
    } finally {
      inflightAuthQueries.delete(key);
    }
  })();

  inflightAuthQueries.set(key, queryPromise);
  return queryPromise;
}

/**
 * Invalidates cached auth/RBAC state immediately when user active status or role permissions change.
 */
export function invalidateAuthUserCache(userId?: string): void {
  if (!userId) {
    authUserCache.clear();
    return;
  }
  const targetKey = `id:${userId}`;
  const entry = authUserCache.get(targetKey);
  if (entry?.user?.email) {
    authUserCache.delete(`email:${entry.user.email.toLowerCase()}`);
  }
  authUserCache.delete(targetKey);
}
