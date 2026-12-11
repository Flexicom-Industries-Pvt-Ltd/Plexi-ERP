"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, CheckCircle2, RefreshCw, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unwrapApiData } from "@/lib/api-client-utils";
import type { NotificationsSummary } from "@/services/notifications.service";

const POLL_MS = 60_000;

export function ActionBellPopover() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<NotificationsSummary | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadSummary = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const qs = forceRefresh ? "?refresh=1" : "";
      const res = await fetch(`/api/notifications/summary${qs}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = await res.json();
      const parsed = unwrapApiData<NotificationsSummary>(json);
      if (parsed) setData(parsed);
    } catch {
      // Silently ignore transient network blips
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadSummary(false);
      }
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [loadSummary]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const badgeCount = data?.totalCount ?? 0;
  const hasCritical = (data?.criticalCount ?? 0) > 0;

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label="Operational Notifications"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadSummary(false);
        }}
        className="relative h-8 w-8 p-0 text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
        title="Action Center & Alerts"
      >
        <Bell className="h-4 w-4" />
        {badgeCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center leading-none ${
              hasCritical ? "bg-rose-600" : "bg-amber-600"
            }`}
          >
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        )}
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Action Center Alerts"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/80">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                Action Center
              </h3>
              <p className="text-[11px] text-slate-500">
                Live operational items for your role
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadSummary(true)}
              disabled={loading}
              aria-label="Refresh notifications"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {!data || data.items.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-1.5">
                <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto" />
                <p className="text-xs font-medium text-slate-800">
                  All caught up
                </p>
                <p className="text-[11px] text-slate-500">
                  No pending approvals, gate holds, or critical alerts.
                </p>
              </div>
            ) : (
              data.items.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex items-start justify-between gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                        item.severity === "CRITICAL"
                          ? "bg-rose-500"
                          : item.severity === "WARN"
                            ? "bg-amber-500"
                            : "bg-sky-500"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          {item.module}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 leading-snug">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-1" />
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
