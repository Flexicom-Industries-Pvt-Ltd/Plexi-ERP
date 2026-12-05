"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface AutoSaveExecutionContext {
  keepalive: boolean;
  silent: boolean;
}

export interface UseDebouncedAutoSaveOptions {
  /** Async save callback reading latest state from refs; throw to record an error. Return "skipped" if nothing needed saving. */
  onSave: (ctx: AutoSaveExecutionContext) => Promise<"saved" | "skipped" | void>;
  /** Debounce interval in milliseconds (default: 1500ms). */
  delayMs?: number;
  /** Flush dirty edits when navigating away or closing the tab (default: true). */
  flushOnUnload?: boolean;
}

export interface UseDebouncedAutoSaveResult {
  isAutoSaving: boolean;
  lastAutoSavedAt: Date | null;
  autoSaveError: string | null;
  isDirtyRef: React.MutableRefObject<boolean>;
  markDirtyAndSchedule: (overrideDelayMs?: number) => void;
  flush: (ctx?: Partial<AutoSaveExecutionContext>) => Promise<void>;
  cancel: () => void;
  reset: (initialSavedAt?: Date | null) => void;
  setLastAutoSavedAt: React.Dispatch<React.SetStateAction<Date | null>>;
  clearError: () => void;
}

/**
 * Reliable, non-clobbering debounced auto-save engine matching Loom's production standard.
 * - Uses refs for `onSave` so realtime hook updates never cancel active timers.
 * - Serializes in-flight saves with a pending queue (`queuedRef`) to drop zero keystrokes.
 * - Surfaces `autoSaveError` and `flush` (`onRetry`) for `<AutoSaveStatusPill />`.
 */
export function useDebouncedAutoSave({
  onSave,
  delayMs = 1500,
  flushOnUnload = true,
}: UseDebouncedAutoSaveOptions): UseDebouncedAutoSaveResult {
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<Date | null>(null);
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDirtyRef = useRef(false);
  const isSavingRef = useRef(false);
  const queuedRef = useRef(false);
  const isMountedRef = useRef(true);

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const executeRun = useCallback(async (ctx: AutoSaveExecutionContext) => {
    if (isSavingRef.current) {
      queuedRef.current = true;
      return;
    }

    isSavingRef.current = true;
    queuedRef.current = false;
    if (isMountedRef.current) {
      setIsAutoSaving(true);
      setAutoSaveError(null);
    }

    try {
      const outcome = await onSaveRef.current(ctx);
      if (outcome !== "skipped") {
        isDirtyRef.current = false;
        if (isMountedRef.current) {
          setLastAutoSavedAt(new Date());
          setAutoSaveError(null);
        }
      } else {
        isDirtyRef.current = false;
      }
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err || "Auto-save failed");
      if (isMountedRef.current) {
        setAutoSaveError(msg);
      }
    } finally {
      isSavingRef.current = false;
      if (queuedRef.current && isMountedRef.current) {
        queuedRef.current = false;
        void executeRun({ keepalive: false, silent: true });
      } else if (isMountedRef.current) {
        setIsAutoSaving(false);
      }
    }
  }, []);

  const flush = useCallback(
    async (ctx?: Partial<AutoSaveExecutionContext>) => {
      cancel();
      await executeRun({
        keepalive: Boolean(ctx?.keepalive),
        silent: ctx?.silent ?? true,
      });
    },
    [cancel, executeRun]
  );

  const markDirtyAndSchedule = useCallback(
    (overrideDelayMs?: number) => {
      isDirtyRef.current = true;
      cancel();
      const wait = overrideDelayMs ?? delayMs;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void executeRun({ keepalive: false, silent: true });
      }, wait);
    },
    [cancel, delayMs, executeRun]
  );

  const reset = useCallback(
    (initialSavedAt: Date | null = null) => {
      cancel();
      queuedRef.current = false;
      isDirtyRef.current = false;
      setAutoSaveError(null);
      setLastAutoSavedAt(initialSavedAt);
    },
    [cancel]
  );

  const clearError = useCallback(() => {
    setAutoSaveError(null);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;

    const handleBeforeUnload = () => {
      if (flushOnUnload && isDirtyRef.current && !isSavingRef.current) {
        cancel();
        void onSaveRef.current({ keepalive: true, silent: true }).catch(() => {});
      }
    };

    if (flushOnUnload && typeof window !== "undefined") {
      window.addEventListener("beforeunload", handleBeforeUnload);
    }

    return () => {
      isMountedRef.current = false;
      if (flushOnUnload && typeof window !== "undefined") {
        window.removeEventListener("beforeunload", handleBeforeUnload);
      }
      if (flushOnUnload && isDirtyRef.current && !isSavingRef.current) {
        void onSaveRef.current({ keepalive: true, silent: true }).catch(() => {});
      }
      cancel();
    };
  }, [cancel, flushOnUnload]);

  return {
    isAutoSaving,
    lastAutoSavedAt,
    autoSaveError,
    isDirtyRef,
    markDirtyAndSchedule,
    flush,
    cancel,
    reset,
    setLastAutoSavedAt,
    clearError,
  };
}
