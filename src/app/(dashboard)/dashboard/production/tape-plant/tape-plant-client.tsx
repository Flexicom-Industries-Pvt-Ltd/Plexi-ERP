"use client";

import React, { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useSearchParams, useRouter } from "next/navigation";
import { format, addDays, subDays } from "date-fns";
import { PageSkeleton } from "@/components/layout/PageSkeleton";
import {
  ClipboardList,
  Thermometer,
  Gauge,
  FlaskConical,
  PackageCheck,
  Boxes,
  BarChart3,
  Calendar,
  Clock,
  ChevronLeft,
  ChevronRight,
  Layers,
  ArrowRightLeft,
} from "lucide-react";
import { useProductionShifts } from "@/hooks/useProductionShifts";

const tabFallback = () => <PageSkeleton compact />;

const TapePlantPlanningSection = dynamic(
  () => import("@/components/tape-plant/TapePlantPlanningSection").then((m) => m.TapePlantPlanningSection),
  { loading: tabFallback }
);
const ProcessTemperatureSection = dynamic(
  () => import("@/components/tape-plant/ProcessTemperatureSection").then((m) => m.ProcessTemperatureSection),
  { loading: tabFallback }
);
const ProcessDriveParameterSection = dynamic(
  () => import("@/components/tape-plant/ProcessDriveParameterSection").then((m) => m.ProcessDriveParameterSection),
  { loading: tabFallback }
);
const RawMaterialSection = dynamic(
  () => import("@/components/tape-plant/RawMaterialSection").then((m) => m.RawMaterialSection),
  { loading: tabFallback }
);
const PostProductionSection = dynamic(
  () => import("@/components/tape-plant/PostProductionSection").then((m) => m.PostProductionSection),
  { loading: tabFallback }
);
const BobbinStockSummarySection = dynamic(
  () => import("@/components/tape-plant/BobbinStockSummarySection").then((m) => m.BobbinStockSummarySection),
  { loading: tabFallback }
);
const BobbinIssueSection = dynamic(
  () => import("@/components/tape-plant/BobbinIssueSection").then((m) => m.BobbinIssueSection),
  { loading: tabFallback }
);
const TapePlantReportSection = dynamic(
  () => import("@/components/tape-plant/TapePlantReportSection").then((m) => m.TapePlantReportSection),
  { loading: tabFallback }
);

export type TapePlantTab =
  | "planning"
  | "temperature"
  | "drive"
  | "raw-material"
  | "post-production"
  | "bobbin-stock"
  | "bobbin-issue"
  | "reports";

const TABS = [
  { id: "planning" as TapePlantTab, label: "1. Planning", icon: ClipboardList },
  { id: "temperature" as TapePlantTab, label: "2. Temperature", icon: Thermometer },
  { id: "drive" as TapePlantTab, label: "3. Drive Parameters", icon: Gauge },
  { id: "raw-material" as TapePlantTab, label: "4. Raw Material", icon: FlaskConical },
  { id: "post-production" as TapePlantTab, label: "5. Post Production & QC", icon: PackageCheck },
  { id: "bobbin-stock" as TapePlantTab, label: "6. Bobbin Stock Summary", icon: Boxes },
  { id: "bobbin-issue" as TapePlantTab, label: "7. Bobbin Issue", icon: ArrowRightLeft },
  { id: "reports" as TapePlantTab, label: "8. Reports", icon: BarChart3 },
];

const TAB_META: Record<
  TapePlantTab,
  {
    title: string;
    subtitle: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
    showRootDateShift: boolean;
  }
> = {
  planning: {
    title: "Tape Plant Planning",
    subtitle: "Excel-like spreadsheet workspace for Tape Plant shift planning, telemetry, material consumption, output, and reports.",
    badge: "v1.1 Tabular",
    icon: ClipboardList,
    showRootDateShift: true,
  },
  temperature: {
    title: "Process Temperature",
    subtitle: "Real-time extruder zones, adaptor, die, water bath, and godet temperature tracking.",
    badge: "Telemetry",
    icon: Thermometer,
    showRootDateShift: true,
  },
  drive: {
    title: "Process Drive Parameters",
    subtitle: "Extruder speed, godet ratio, winder tension, line speed, and telemetry parameters.",
    badge: "Drive Sync",
    icon: Gauge,
    showRootDateShift: true,
  },
  "raw-material": {
    title: "Raw Material Consumption",
    subtitle: "Live batch mixing, polymer resin, calcium carbonate, and masterbatch material tracking.",
    badge: "Formulation",
    icon: FlaskConical,
    showRootDateShift: true,
  },
  "post-production": {
    title: "Post Production Entry & QC",
    subtitle: "Per-recipe shift output entry, net production, quality inspection, and shift wastage records.",
    badge: "Auto-Save",
    icon: PackageCheck,
    showRootDateShift: true,
  },
  "bobbin-stock": {
    title: "Bobbin Stock Summary",
    subtitle: "Cumulative finished bobbin stock and crate inventory derived from Post-Production Net Output minus Loom Issues.",
    badge: "Inventory Stock",
    icon: Boxes,
    showRootDateShift: false,
  },
  "bobbin-issue": {
    title: "Bobbin Issue to Looms & Transaction Ledger",
    subtitle: "Issue finished crates and bobbins to circular looms with auto KG calculation, issue slips, and unified inward/outward ledger.",
    badge: "Loom Issue",
    icon: ArrowRightLeft,
    showRootDateShift: false,
  },
  reports: {
    title: "Tape Plant Reports",
    subtitle: "Comprehensive shift logs, operator performance, wastage trends, and consolidated exports.",
    badge: "Analytics",
    icon: BarChart3,
    showRootDateShift: false,
  },
};

export function TapePlantClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab") as TapePlantTab | null;
  const dateParam = searchParams.get("date");
  const shiftIdParam = searchParams.get("shiftId");

  const activeTab: TapePlantTab =
    tabParam && TABS.some((t) => t.id === tabParam) ? tabParam : "planning";

  const handleTabChange = (tabId: TapePlantTab) => {
    router.replace(`/dashboard/production/tape-plant?tab=${tabId}`, { scroll: false });
  };

  const [selectedDate, setSelectedDate] = useState(() =>
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
      ? dateParam
      : new Date().toISOString().slice(0, 10)
  );
  const { shifts, allowDayNight } = useProductionShifts();
  const [selectedShiftId, setSelectedShiftId] = useState(() => shiftIdParam || "ALL");

  useEffect(() => {
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      setSelectedDate(dateParam);
    }
    if (shiftIdParam) {
      setSelectedShiftId(shiftIdParam);
    }
  }, [dateParam, shiftIdParam]);

  useEffect(() => {
    if (shifts.length > 0 && (!selectedShiftId || selectedShiftId === "ALL")) {
      if (!allowDayNight) {
        setSelectedShiftId(shifts[0].id);
      }
    }
  }, [shifts, allowDayNight, selectedShiftId]);

  const handlePrevDay = () => {
    const current = new Date(selectedDate);
    setSelectedDate(subDays(current, 1).toISOString().slice(0, 10));
  };

  const handleNextDay = () => {
    const current = new Date(selectedDate);
    setSelectedDate(addDays(current, 1).toISOString().slice(0, 10));
  };

  const handleToday = () => {
    setSelectedDate(new Date().toISOString().slice(0, 10));
  };

  const isAllShifts = selectedShiftId === "ALL";
  const currentShift = shifts.find((s) => s.id === selectedShiftId);
  const shiftName = isAllShifts ? "All Shifts (Day + Night)" : (currentShift?.name || "Shift A");

  const currentTabMeta = TAB_META[activeTab] || TAB_META.planning;
  const HeaderIcon = currentTabMeta.icon;

  return (
    <div className="space-y-6 w-full min-w-0 max-w-full">
      {/* Module Title & Shift/Date Selector Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 bg-primary/10 text-primary rounded-xl shrink-0">
                <HeaderIcon className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
                  {currentTabMeta.title}
                </h1>
              </div>
            </div>
          </div>

          {/* Date & Shift Context Control (Hidden on tabs with their own dedicated range/filter systems like Bobbin Stock) */}
          {currentTabMeta.showRootDateShift && (
            <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-2.5 rounded-xl border border-slate-200 shrink-0">
              {/* Date Navigator */}
              <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-200 p-1 shadow-sm">
                <button
                  type="button"
                  onClick={handlePrevDay}
                  title="Previous Day"
                  className="p-1 hover:bg-slate-100 rounded text-slate-600 transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="px-2 py-1 text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer"
                />
                <button
                  type="button"
                  onClick={handleNextDay}
                  title="Next Day"
                  className="p-1 hover:bg-slate-100 rounded text-slate-600 transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleToday}
                  className="px-2 py-0.5 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
                >
                  Today
                </button>
              </div>

              {/* Shift Picker (Hidden on planning tab where shifts are assigned per row in the planning grid) */}
              {activeTab !== "planning" && (
                <div className="flex items-center gap-2 bg-white rounded-lg border border-slate-200 px-3 py-1 shadow-sm">
                  <Clock className="h-4 w-4 text-slate-400" />
                  <select
                    value={selectedShiftId}
                    onChange={(e) => setSelectedShiftId(e.target.value)}
                    className="text-xs font-bold text-slate-800 bg-transparent outline-none cursor-pointer pr-1"
                  >
                    {allowDayNight && <option value="ALL">ALL (Day + Night 24h)</option>}
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Active Section Workspace */}
      <div className="transition-all duration-200 w-full min-w-0 max-w-full">
        {activeTab === "planning" && (
          <TapePlantPlanningSection
            date={selectedDate}
            shiftId="ALL"
            shiftName="All Shifts"
            shifts={shifts}
          />
        )}
        {activeTab === "temperature" && (
          <ProcessTemperatureSection date={selectedDate} shiftId={selectedShiftId} shiftName={shiftName} />
        )}
        {activeTab === "drive" && (
          <ProcessDriveParameterSection date={selectedDate} shiftId={selectedShiftId} shiftName={shiftName} />
        )}
        {activeTab === "raw-material" && (
          <RawMaterialSection date={selectedDate} shiftId={selectedShiftId} shiftName={shiftName} />
        )}
        {activeTab === "post-production" && (
          <PostProductionSection date={selectedDate} shiftId={selectedShiftId} shiftName={shiftName} />
        )}
        {activeTab === "bobbin-stock" && (
          <BobbinStockSummarySection
            date={selectedDate}
            shiftId={selectedShiftId}
            shiftName={shiftName}
            onNavigateToPostProduction={() => handleTabChange("post-production")}
            onNavigateToBobbinIssue={() => handleTabChange("bobbin-issue")}
          />
        )}
        {activeTab === "bobbin-issue" && (
          <BobbinIssueSection
            onNavigateToBobbinStock={() => handleTabChange("bobbin-stock")}
          />
        )}
        {activeTab === "reports" && <TapePlantReportSection shifts={shifts} />}
      </div>
    </div>
  );
}
