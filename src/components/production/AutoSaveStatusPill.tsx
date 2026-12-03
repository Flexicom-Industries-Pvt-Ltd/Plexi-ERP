"use client";

import React from "react";
import { AlertCircle, CheckCircle2, CloudCheck } from "lucide-react";

export interface AutoSaveStatusPillProps {
  /** Whether an auto-save network request is currently in flight */
  autoSaving?: boolean;
  /** Timestamp or formatted string of the most recent completed save */
  lastAutoSavedAt?: Date | string | null;
  /** Optional error message; renders a retry action when paired with onRetry */
  saveError?: string | null;
  /** Optional retry callback when an error occurred */
  onRetry?: () => void;
  /** Default label shown before the first edit on a clean sheet */
  idleLabel?: string;
  /** Prefix displayed before formatted timestamp (default: "Saved") */
  savedPrefix?: string;
  className?: string;
}

/**
 * Fixed-slot, zero-CLS auto-save indicator.
 * Always occupies a constant height and minimum width (`min-w-[162px]`, `tabular-nums`)
 * so state transitions (Idle -> Auto-saving... -> Saved HH:MM:SS) never shift buttons or page height.
 */
export function AutoSaveStatusPill({
  autoSaving = false,
  lastAutoSavedAt = null,
  saveError = null,
  onRetry,
  idleLabel = "Auto-save ready",
  savedPrefix = "Saved",
  className = "",
}: AutoSaveStatusPillProps) {
  const formattedTime = React.useMemo(() => {
    if (!lastAutoSavedAt) return "";
    if (typeof lastAutoSavedAt === "string") return lastAutoSavedAt;
    return lastAutoSavedAt.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }, [lastAutoSavedAt]);

  const baseClass =
    "inline-flex items-center justify-center gap-1.5 min-w-[162px] h-7 px-2.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 tabular-nums shadow-2xs transition-colors duration-150";

  if (autoSaving) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`${baseClass} text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/20 ${className}`}
      >
        <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
        <span>Auto-saving...</span>
      </div>
    );
  }

  if (saveError) {
    if (onRetry) {
      return (
        <button
          type="button"
          onClick={onRetry}
          title={`${saveError} — click to retry saving`}
          className={`${baseClass} text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-300 font-semibold cursor-pointer ${className}`}
        >
          <AlertCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
          <span>Save failed · Retry</span>
        </button>
      );
    }

    return (
      <div
        role="status"
        title={saveError}
        className={`${baseClass} text-rose-700 bg-rose-50 border-rose-200 font-semibold cursor-help ${className}`}
      >
        <AlertCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
        <span>Auto-save failed</span>
      </div>
    );
  }

  if (lastAutoSavedAt) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`${baseClass} text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 ${className}`}
      >
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="font-mono text-[11px] tabular-nums">
          {savedPrefix} {formattedTime}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      className={`${baseClass} text-slate-500 bg-slate-50 dark:bg-muted/40 border-slate-200 dark:border-border ${className}`}
    >
      <CloudCheck className="h-3.5 w-3.5 text-slate-400 shrink-0" />
      <span>{idleLabel}</span>
    </div>
  );
}
