"use client";

import React from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { PageSkeleton } from "@/components/layout/PageSkeleton";

const tabFallback = () => <PageSkeleton compact />;

const LoomSummarySection = dynamic(
  () => import("@/components/loom/LoomSummarySection").then((m) => m.LoomSummarySection),
  { loading: tabFallback }
);
const LoomChangeoverSection = dynamic(
  () => import("@/components/loom/LoomChangeoverSection").then((m) => m.LoomChangeoverSection),
  { loading: tabFallback }
);
const LoomReadingSheetSection = dynamic(
  () => import("@/components/loom/LoomReadingSheetSection").then((m) => m.LoomReadingSheetSection),
  { loading: tabFallback }
);
const LoomRollCuttingSection = dynamic(
  () => import("@/components/loom/LoomRollCuttingSection").then((m) => m.LoomRollCuttingSection),
  { loading: tabFallback }
);
const LoomRollStockSection = dynamic(
  () => import("@/components/loom/LoomRollStockSection").then((m) => m.LoomRollStockSection),
  { loading: tabFallback }
);
const LoomProductionReportSection = dynamic(
  () => import("@/components/loom/LoomProductionReportSection").then((m) => m.LoomProductionReportSection),
  { loading: tabFallback }
);
const RollTracingSection = dynamic(
  () => import("@/components/loom/RollTracingSection").then((m) => m.RollTracingSection),
  { loading: tabFallback }
);

export function LoomClient() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const rollParam = searchParams.get("roll") || undefined;

  return (
    <div className="space-y-5 p-4 sm:p-6 max-w-7xl mx-auto min-w-0">
      {tabParam === "changeover" ? (
        <LoomChangeoverSection />
      ) : tabParam === "reading-sheet" || tabParam === "2-hours" || tabParam === "reading" ? (
        <LoomReadingSheetSection />
      ) : tabParam === "roll-cutting" || tabParam === "cutting-report" ? (
        <LoomRollCuttingSection />
      ) : tabParam === "roll-stock" || tabParam === "stock" ? (
        <LoomRollStockSection />
      ) : tabParam === "roll-trace" || tabParam === "trace" ? (
        <RollTracingSection initialRollNumber={rollParam} />
      ) : tabParam === "production-report" || tabParam === "production_report" || tabParam === "report" || tabParam === "reports" ? (
        <LoomProductionReportSection />
      ) : (
        <LoomSummarySection />
      )}
    </div>
  );
}

