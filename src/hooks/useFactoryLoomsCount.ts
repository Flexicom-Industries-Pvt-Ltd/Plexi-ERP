"use client";

import { useEffect, useState } from "react";
import { DEFAULT_TOTAL_FACTORY_LOOMS } from "@/lib/loom/loom-constants";

const CLIENT_CACHE_TTL_MS = 10_000;
let cachedCount: number | null = null;
let cachedAt = 0;
let inflightPromise: Promise<number> | null = null;

export const LOOM_COUNT_UPDATED_EVENT = "plexi:loom-count-updated";

export function broadcastLoomCountUpdated(totalLooms: number): void {
  cachedCount = totalLooms;
  cachedAt = Date.now();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LOOM_COUNT_UPDATED_EVENT, { detail: totalLooms }));
  }
}

async function fetchLoomCountOnce(force = false): Promise<number> {
  const now = Date.now();
  if (!force && cachedCount !== null && now - cachedAt < CLIENT_CACHE_TTL_MS) {
    return cachedCount;
  }
  if (!force && inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = fetch(`/api/data-centre/looms?summaryOnly=true&_t=${now}`, {
    cache: "no-store",
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const n = Number(data?.totalLooms);
      if (Number.isFinite(n) && n >= 1) {
        cachedCount = n;
        cachedAt = Date.now();
        return n;
      }
      return cachedCount ?? DEFAULT_TOTAL_FACTORY_LOOMS;
    })
    .catch(() => cachedCount ?? DEFAULT_TOTAL_FACTORY_LOOMS)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

/**
 * Lightweight cached client hook returning the live configured Circular Loom fleet count.
 * Starts at DEFAULT_TOTAL_FACTORY_LOOMS (94) and stays synced with Data Centre updates.
 */
export function useFactoryLoomsCount(explicitCount?: number | null): number {
  const [totalLooms, setTotalLooms] = useState<number>(
    explicitCount && explicitCount > 0 ? explicitCount : cachedCount ?? DEFAULT_TOTAL_FACTORY_LOOMS
  );

  useEffect(() => {
    if (explicitCount && explicitCount > 0) {
      cachedCount = explicitCount;
      cachedAt = Date.now();
      setTotalLooms(explicitCount);
      return;
    }

    let cancelled = false;
    fetchLoomCountOnce().then((count) => {
      if (!cancelled) setTotalLooms(count);
    });

    const handleUpdated = (evt: Event) => {
      const customEvt = evt as CustomEvent<number>;
      if (typeof customEvt.detail === "number" && customEvt.detail >= 1) {
        setTotalLooms(customEvt.detail);
      } else {
        fetchLoomCountOnce(true).then((count) => {
          if (!cancelled) setTotalLooms(count);
        });
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener(LOOM_COUNT_UPDATED_EVENT, handleUpdated);
    }

    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(LOOM_COUNT_UPDATED_EVENT, handleUpdated);
      }
    };
  }, [explicitCount]);

  return explicitCount && explicitCount > 0 ? explicitCount : totalLooms;
}
