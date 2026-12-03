import React from "react";

export function PageSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "space-y-4 animate-pulse" : "space-y-6 p-4 sm:p-6 max-w-7xl mx-auto animate-pulse"}>
      {/* Header skeleton */}
      <div className="bg-card border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-muted" />
          <div className="space-y-2">
            <div className="h-5 w-52 rounded-md bg-muted" />
            <div className="h-3 w-36 rounded-md bg-muted/70" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-8 w-24 rounded-lg bg-muted" />
          <div className="h-8 w-24 rounded-lg bg-muted" />
          <div className="h-8 w-32 rounded-lg bg-muted" />
        </div>
      </div>

      {/* KPI Bento skeleton */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="bg-card border rounded-xl p-4 space-y-2">
            <div className="h-3 w-20 rounded bg-muted/70" />
            <div className="h-7 w-24 rounded bg-muted" />
          </div>
        ))}
      </div>

      {/* Table skeleton */}
      <div className="bg-card border rounded-xl overflow-hidden">
        <div className="p-4 border-b bg-muted/30 flex items-center justify-between">
          <div className="h-4 w-44 rounded bg-muted" />
          <div className="h-8 w-28 rounded-lg bg-muted" />
        </div>
        <div className="divide-y">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="p-3.5 flex items-center gap-4">
              <div className="h-4 w-10 rounded bg-muted/70" />
              <div className="h-4 flex-1 rounded bg-muted/60" />
              <div className="h-4 w-24 rounded bg-muted/70" />
              <div className="h-4 w-20 rounded bg-muted/60" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
