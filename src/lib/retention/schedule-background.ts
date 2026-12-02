import { after } from "next/server";

/**
 * Schedules a non-blocking background maintenance task using Next.js `after()`
 * so Vercel/serverless functions stay alive until completion after returning
 * the HTTP response, with safe fallback outside request scopes (e.g. unit tests).
 */
export function scheduleRetentionBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task().catch((err) => {
      console.warn("[Retention Background] Task failed:", err);
    });
  }
}
