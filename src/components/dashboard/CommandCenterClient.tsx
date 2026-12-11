"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Factory,
  FileCheck2,
  Minimize2,
  Monitor,
  PackageSearch,
  QrCode,
  Recycle,
  RefreshCw,
  ScrollText,
  Truck,
  UserCheck,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DocumentQrScannerModal } from "@/components/document-control/DocumentQrScannerModal";
import { useKiosk } from "@/components/providers/KioskProvider";
import { unwrapApiData } from "@/lib/api-client-utils";
import type { ParsedScannedQr } from "@/lib/document-control/qr-helper";
import type {
  DashboardAlertItem,
  DashboardOverview,
  DashboardScope,
  RecentFeedItem,
} from "@/services/dashboard.service";

interface CommandCenterClientProps {
  initialData: DashboardOverview;
  userName: string;
  roleName: string;
}

const POLL_INTERVAL_MS = 45_000;
const KIOSK_POLL_INTERVAL_MS = 15_000;

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "—";
  }
}

export function CommandCenterClient({
  initialData,
  userName,
  roleName,
}: CommandCenterClientProps) {
  const router = useRouter();
  const { isKiosk, enterKiosk, exitKiosk } = useKiosk();
  const [data, setData] = useState<DashboardOverview>(initialData);
  const [scope, setScope] = useState<DashboardScope>(initialData.scope);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feedFilter, setFeedFilter] = useState<"ALL" | "DOC" | "LOG">("ALL");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [kioskClock, setKioskClock] = useState<string>("");

  const loadOverview = useCallback(
    async (nextScope: DashboardScope, forceRefresh = false) => {
      setIsRefreshing(true);
      try {
        const params = new URLSearchParams({ scope: nextScope });
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/dashboard/overview?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = await res.json();
        const nextData = unwrapApiData<DashboardOverview>(json);
        if (nextData?.dateKey) {
          setData(nextData);
        }
      } catch {
        // Silently preserve last known snapshot on transient network blips
      } finally {
        setIsRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    const interval = isKiosk ? KIOSK_POLL_INTERVAL_MS : POLL_INTERVAL_MS;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadOverview(scope, false);
      }
    }, interval);
    return () => window.clearInterval(id);
  }, [loadOverview, scope, isKiosk]);

  useEffect(() => {
    if (!isKiosk) {
      setKioskClock("");
      return;
    }
    const updateClock = () => {
      setKioskClock(
        new Date().toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        })
      );
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, [isKiosk]);

  const handleScopeChange = (nextScope: DashboardScope) => {
    if (nextScope === scope) return;
    setScope(nextScope);
    void loadOverview(nextScope, false);
  };

  const handleQrDetected = (parsed: ParsedScannedQr) => {
    setScannerOpen(false);
    if (!parsed.docRef) return;
    if (data.visibleSections.documents) {
      const qs = new URLSearchParams({ ref: parsed.docRef });
      if (parsed.sig) qs.set("sig", parsed.sig);
      router.push(`/dashboard/documents?${qs.toString()}`);
      return;
    }
    const verifyQs = parsed.sig ? `?s=${encodeURIComponent(parsed.sig)}` : "";
    router.push(`/verify/${encodeURIComponent(parsed.docRef)}${verifyQs}`);
  };

  // Build up to 5 executive KPI strips scoped strictly to readable modules
  const kpiCards = useMemo(() => {
    const cards: Array<{
      id: string;
      title: string;
      value: string;
      unit?: string;
      sub: string;
      accent: string;
      badge?: { text: string; tone: "warn" | "ok" | "crit" };
      icon: React.ComponentType<{ className?: string }>;
      href: string;
    }> = [];

    if (data.visibleSections.gate && data.gate) {
      const attention = data.gate.verificationPending + data.gate.onHold;
      cards.push({
        id: "gate",
        title: "Gate Yard",
        value: String(data.gate.inside),
        unit: "inside",
        sub: `${data.gate.loading} load • ${data.gate.unloading} unload • ${data.gate.gateOutToday} out today`,
        accent: "text-blue-600 bg-blue-500/10",
        badge:
          attention > 0
            ? { text: `${attention} hold/verify`, tone: data.gate.onHold > 0 ? "crit" : "warn" }
            : { text: "Flowing", tone: "ok" },
        icon: Truck,
        href: "/dashboard/gate",
      });
    }

    if (data.visibleSections.production && data.production) {
      const hasRollTraceStage = data.production.stages.some((s) =>
        ["tape-plant", "loom", "lamination", "printing", "valvomatic", "convertex"].includes(s.key)
      );
      const rpStage = data.production.stages.find((s) => s.key === "recycling-plant");
      const firstStageHref = data.production.stages[0]?.href ?? "/dashboard";

      cards.push({
        id: "production",
        title: scope === "yesterday" ? "Yesterday Output" : "Today Output",
        value: data.production.totalFabricAndExtrusionKg.toLocaleString("en-IN"),
        unit: "kg",
        sub:
          data.production.totalBagsPcs > 0
            ? `${data.production.totalBagsPcs.toLocaleString("en-IN")} bags • ${data.production.activeStagesCount}/${data.production.totalVisibleStages} active`
            : `${data.production.activeStagesCount}/${data.production.totalVisibleStages} stages reporting`,
        accent: "text-primary bg-primary/10",
        badge:
          data.production.activeStagesCount > 0
            ? { text: "Live", tone: "ok" }
            : { text: "Idle", tone: "warn" },
        icon: Factory,
        href: hasRollTraceStage ? "/dashboard/production/roll-trace" : firstStageHref,
      });

      cards.push({
        id: "scrap-rp",
        title: rpStage ? "Wastage & RP" : "Process Wastage",
        value:
          data.production.avgWastePct !== null ? `${data.production.avgWastePct}%` : "0%",
        unit: `${data.production.totalWasteKg.toLocaleString("en-IN")} kg`,
        sub: rpStage
          ? `RP Granules: ${data.production.rpRecoveredKg.toLocaleString("en-IN")} kg`
          : `${data.production.activeStagesCount}/${data.production.totalVisibleStages} visible stage${data.production.totalVisibleStages === 1 ? "" : "s"}`,
        accent: "text-emerald-600 bg-emerald-500/10",
        badge:
          data.production.avgWastePct !== null && data.production.avgWastePct > 5
            ? { text: "High Waste", tone: "warn" }
            : { text: "In Spec", tone: "ok" },
        icon: Recycle,
        href: rpStage?.href ?? firstStageHref,
      });
    }

    if (data.visibleSections.inventory && data.inventory) {
      cards.push({
        id: "inventory",
        title: "Store & RM Risk",
        value: String(data.inventory.lowStockCount),
        unit: "low stock",
        sub: `${data.inventory.pendingReceipts} pending GRN • ${data.inventory.totalItems} SKUs`,
        accent:
          data.inventory.lowStockCount > 0
            ? "text-amber-600 bg-amber-500/10"
            : "text-emerald-600 bg-emerald-500/10",
        badge:
          data.inventory.lowStockCount > 0
            ? { text: "Reorder", tone: "warn" }
            : { text: "Healthy", tone: "ok" },
        icon: PackageSearch,
        href:
          data.inventory.pendingReceipts > 0 && data.inventory.lowStockCount === 0
            ? "/dashboard/inventory/gate-receipts"
            : "/dashboard/inventory/items",
      });
    }

    if (data.visibleSections.hr && data.hr) {
      const bioOk =
        data.hr.devicesTotal > 0 && data.hr.devicesOnline === data.hr.devicesTotal;
      cards.push({
        id: "hr",
        title: "Manpower & Bio",
        value: String(data.hr.presentCount),
        unit: "present",
        sub: `${data.hr.devicesOnline}/${data.hr.devicesTotal} devices • ${data.hr.missPunchCount} open punch`,
        accent: bioOk ? "text-indigo-600 bg-indigo-500/10" : "text-rose-600 bg-rose-500/10",
        badge:
          data.hr.devicesTotal === 0
            ? undefined
            : bioOk
              ? { text: "Online", tone: "ok" }
              : { text: "Bio Offline", tone: "crit" },
        icon: UserCheck,
        href: "/dashboard/hr",
      });
    }

    if (data.visibleSections.documents && data.documents && cards.length < 5) {
      cards.push({
        id: "documents",
        title: "Doc Control",
        value: String(data.documents.issuedToday),
        unit: "issued",
        sub: `${data.documents.printCount} print • ${data.documents.whatsappCount} PDF • ${data.documents.retractedToday} retracted`,
        accent: "text-sky-600 bg-sky-500/10",
        badge: { text: "QR Signed", tone: "ok" },
        icon: FileCheck2,
        href: "/dashboard/documents",
      });
    }

    return cards.slice(0, 5);
  }, [data, scope]);

  const visibleFeed = useMemo(() => {
    const filtered =
      feedFilter === "ALL"
        ? data.recentLogs
        : data.recentLogs.filter((item) => item.kind === feedFilter);
    return filtered.slice(0, 5);
  }, [data.recentLogs, feedFilter]);

  const hasFeedTabs = data.visibleSections.documents && data.visibleSections.audit;

  return (
    <div className={`flex flex-col gap-2.5 lg:h-full lg:min-h-0 select-none sm:select-auto ${isKiosk ? "text-slate-100" : ""}`}>
      {/* BAND 1: Compact Command Bar */}
      <div
        className={`shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 shadow-xs backdrop-blur-sm ${
          isKiosk
            ? "border-slate-800 bg-slate-900/95 text-slate-50"
            : "border-border/60 bg-card/85"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isKiosk ? "bg-sky-500/20 text-sky-400" : "bg-primary/10 text-primary"}`}>
            <Activity className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className={`text-sm sm:text-base font-bold tracking-tight truncate ${isKiosk ? "text-white sm:text-lg" : "text-foreground"}`}>
                {isKiosk ? "Flexicom Shop-Floor Live Board" : "Factory Command Center"}
              </h1>
              <span className={`hidden sm:inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${isKiosk ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-500/10 text-emerald-700"}`}>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {isKiosk ? `Auto 15s • ${data.dateKey}` : `Live • ${data.dateKey}`}
              </span>
              {isKiosk && kioskClock && (
                <span className="hidden md:inline-flex items-center rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300 tabular-nums">
                  {kioskClock}
                </span>
              )}
            </div>
            <p className={`text-[11px] truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
              {userName} ({roleName}) • Updated {formatClockTime(data.generatedAt)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Today vs Yesterday Toggle */}
          <div className={`inline-flex rounded-lg border p-0.5 ${isKiosk ? "border-slate-700 bg-slate-800/80" : "border-border/70 bg-muted/40"}`}>
            <button
              type="button"
              onClick={() => handleScopeChange("today")}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                scope === "today"
                  ? isKiosk
                    ? "bg-slate-700 text-white shadow-xs"
                    : "bg-background text-foreground shadow-xs"
                  : isKiosk
                    ? "text-slate-400 hover:text-white"
                    : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleScopeChange("yesterday")}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                scope === "yesterday"
                  ? isKiosk
                    ? "bg-slate-700 text-white shadow-xs"
                    : "bg-background text-foreground shadow-xs"
                  : isKiosk
                    ? "text-slate-400 hover:text-white"
                    : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Yesterday
            </button>
          </div>

          {!isKiosk && data.visibleSections.production && (
            <Link
              href="/dashboard/production/approvals"
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-input bg-background text-xs font-medium text-foreground hover:bg-accent transition-colors"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-primary" />
              <span>Approvals</span>
            </Link>
          )}

          {!isKiosk && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setScannerOpen(true)}
              className="h-8 gap-1.5 px-2.5 text-xs cursor-pointer"
            >
              <QrCode className="h-3.5 w-3.5 text-primary" />
              <span className="hidden sm:inline">Scan QR</span>
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={() => void loadOverview(scope, true)}
            className={`h-8 gap-1.5 px-2.5 text-xs cursor-pointer ${isKiosk ? "border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700 hover:text-white" : ""}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">Refresh</span>
          </Button>

          {isKiosk ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exitKiosk}
              className="h-8 gap-1.5 px-2.5 text-xs border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 hover:text-white cursor-pointer"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Exit TV Mode</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={enterKiosk}
              title="Open full-screen shop-floor TV live board"
              className="h-8 gap-1.5 px-2.5 text-xs cursor-pointer"
            >
              <Monitor className="h-3.5 w-3.5 text-primary" />
              <span className="hidden md:inline">TV Mode</span>
            </Button>
          )}
        </div>
      </div>

      {/* BAND 2: RBAC-Scoped KPI Strips (Single Horizontal Row on Desktop) */}
      {kpiCards.length > 0 && (
        <div
          className={`shrink-0 grid gap-2.5 grid-cols-2 sm:grid-cols-3 ${
            kpiCards.length >= 5
              ? "xl:grid-cols-5"
              : kpiCards.length === 4
                ? "lg:grid-cols-4"
                : kpiCards.length === 3
                  ? "lg:grid-cols-3"
                  : "lg:grid-cols-2"
          }`}
        >
          {kpiCards.map((card) => (
            <Link key={card.id} href={card.href} className="group block min-w-0">
              <Card
                className={`h-full px-3 py-2.5 shadow-xs transition-all ${
                  isKiosk
                    ? "border-slate-800 bg-slate-900 text-slate-100 hover:border-sky-500/50"
                    : "border-border/60 bg-card/90 hover:border-primary/40 hover:shadow-sm"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[11px] font-semibold uppercase tracking-wide truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                    {card.title}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {card.badge && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          card.badge.tone === "crit"
                            ? isKiosk ? "bg-rose-500/25 text-rose-300" : "bg-rose-500/15 text-rose-700"
                            : card.badge.tone === "warn"
                              ? isKiosk ? "bg-amber-500/25 text-amber-300" : "bg-amber-500/15 text-amber-700"
                              : isKiosk ? "bg-emerald-500/25 text-emerald-300" : "bg-emerald-500/15 text-emerald-700"
                        }`}
                      >
                        {card.badge.text}
                      </span>
                    )}
                    <div className={`rounded-md p-1.5 ${card.accent}`}>
                      <card.icon className="h-3.5 w-3.5" />
                    </div>
                  </div>
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className={`text-xl sm:text-2xl font-bold tracking-tight tabular-nums ${isKiosk ? "text-white sm:text-3xl" : "text-foreground"}`}>
                    {card.value}
                  </span>
                  {card.unit && (
                    <span className={`text-xs font-medium ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                      {card.unit}
                    </span>
                  )}
                </div>
                <p className={`mt-0.5 text-[11px] truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                  {card.sub}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {/* BAND 3: Core Split Workspace (Fills Remaining Viewport Without Page Scroll) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* LEFT COLUMN (7 cols): Production Pipeline OR Domain Watchlist for Non-Production Roles */}
        <Card className={`lg:col-span-7 flex flex-col min-h-0 shadow-xs overflow-hidden ${isKiosk ? "border-slate-800 bg-slate-900 text-slate-100" : "border-border/60 bg-card/90"}`}>
          {data.visibleSections.production && data.production ? (
            <>
              <div className={`shrink-0 flex items-center justify-between border-b px-3.5 py-2 ${isKiosk ? "border-slate-800" : "border-border/60"}`}>
                <div className="flex items-center gap-2 min-w-0">
                  <Factory className={`h-4 w-4 shrink-0 ${isKiosk ? "text-sky-400" : "text-primary"}`} />
                  <h2 className={`text-xs sm:text-sm font-semibold truncate ${isKiosk ? "text-white" : "text-foreground"}`}>
                    Production Line Pulse ({data.production.stages.length} Stages)
                  </h2>
                </div>
                <Link
                  href="/dashboard/production/roll-trace"
                  className={`inline-flex items-center gap-1 text-xs font-medium hover:underline shrink-0 ${isKiosk ? "text-sky-400" : "text-primary"}`}
                >
                  Roll Trace <ArrowRight className="h-3 w-3" />
                </Link>
              </div>

              <div className={`flex-1 min-h-0 divide-y flex flex-col justify-between overflow-y-auto lg:overflow-hidden ${isKiosk ? "divide-slate-800" : "divide-border/50"}`}>
                {data.production.stages.map((stage) => (
                  <Link
                    key={stage.key}
                    href={stage.href}
                    className={`flex flex-1 items-center justify-between gap-2 px-3.5 py-1.5 transition-colors min-h-[38px] ${isKiosk ? "hover:bg-slate-800/70" : "hover:bg-muted/40"}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          stage.status === "WARN"
                            ? "bg-amber-500"
                            : stage.status === "ACTIVE"
                              ? "bg-emerald-500"
                              : isKiosk ? "bg-slate-600" : "bg-slate-300"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className={`text-xs font-semibold truncate ${isKiosk ? "text-slate-100" : "text-foreground"}`}>
                          {stage.label}
                        </div>
                        <div className={`text-[11px] truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                          {stage.secondaryMetric}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <span className={`text-xs sm:text-sm font-bold tabular-nums ${isKiosk ? "text-white sm:text-base" : "text-foreground"}`}>
                          {stage.primaryMetric}
                        </span>{" "}
                        <span className={`text-[11px] ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                          {stage.primaryUnit}
                        </span>
                      </div>

                      <div className="w-24 text-right hidden sm:block">
                        {stage.wastePct !== null ? (
                          <span
                            className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                              stage.wastePct > 5
                                ? "bg-rose-500/10 text-rose-700"
                                : stage.wastePct > 2.5
                                  ? "bg-amber-500/10 text-amber-700"
                                  : "bg-emerald-500/10 text-emerald-700"
                            }`}
                          >
                            {stage.wastePct}% • {stage.wasteKg}kg
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {stage.wasteKg > 0 ? `${stage.wasteKg} kg waste` : "—"}
                          </span>
                        )}
                      </div>

                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                    </div>
                  </Link>
                ))}
              </div>
            </>
          ) : data.visibleSections.gate && data.gate ? (
            <RoleFocusedSummary
              title="Gate & Yard Breakdown"
              href="/dashboard/gate"
              linkLabel="Open Gate Control"
              rows={[
                { label: "Total Vehicles Inside", value: String(data.gate.inside) },
                { label: "Document Verification Pending", value: String(data.gate.verificationPending) },
                { label: "Parking / Waiting / Ready", value: String(data.gate.waiting) },
                { label: "Currently Loading", value: String(data.gate.loading) },
                { label: "Currently Unloading", value: String(data.gate.unloading) },
                { label: "On Hold", value: String(data.gate.onHold) },
                { label: "Completed Gate-Out Today", value: String(data.gate.gateOutToday) },
              ]}
            />
          ) : data.visibleSections.inventory && data.inventory ? (
            <RoleFocusedSummary
              title="Critical Store Watchlist"
              href="/dashboard/inventory/items"
              linkLabel="Open Inventory"
              rows={
                data.inventory.topLowStock.length > 0
                  ? data.inventory.topLowStock.map((item) => ({
                      label: `${item.name} (${item.code})`,
                      value: `${item.currentStock} / min ${item.minimumStock} ${item.unit}`,
                    }))
                  : [
                      {
                        label: "All monitored SKUs above minimum threshold",
                        value: `${data.inventory.totalItems} active`,
                      },
                    ]
              }
            />
          ) : (
            <RoleFocusedSummary
              title="Workspace Overview"
              href="/dashboard/profile"
              linkLabel="My Profile"
              rows={[
                { label: "Active Role", value: roleName },
                { label: "Business Date (IST)", value: data.dateKey },
                {
                  label: "System Status",
                  value: "Authenticated & Ready",
                },
              ]}
            />
          )}
        </Card>

        {/* RIGHT COLUMN (5 cols): Top = Action Required Alerts | Bottom = Recent Docs & Logs */}
        <div className="lg:col-span-5 flex flex-col gap-2.5 min-h-0">
          {/* Action Required / Exceptions */}
          <Card className={`flex-1 min-h-0 flex flex-col shadow-xs overflow-hidden ${isKiosk ? "border-slate-800 bg-slate-900 text-slate-100" : "border-border/60 bg-card/90"}`}>
            <div className={`shrink-0 flex items-center justify-between border-b px-3.5 py-2 ${isKiosk ? "border-slate-800" : "border-border/60"}`}>
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 ${
                    data.alerts.length > 0 ? "text-amber-500" : "text-emerald-500"
                  }`}
                />
                <h2 className={`text-xs sm:text-sm font-semibold truncate ${isKiosk ? "text-white" : "text-foreground"}`}>
                  Action Required
                </h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                  data.alerts.length > 0
                    ? isKiosk ? "bg-amber-500/20 text-amber-300" : "bg-amber-500/15 text-amber-700"
                    : isKiosk ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-500/15 text-emerald-700"
                }`}
              >
                {data.alerts.length > 0 ? `${data.alerts.length} active` : "All clear"}
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col justify-center overflow-y-auto lg:overflow-hidden">
              {data.alerts.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-4 text-center">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500 mb-1" />
                  <p className={`text-xs font-medium ${isKiosk ? "text-slate-100" : "text-foreground"}`}>
                    No active factory bottlenecks
                  </p>
                  <p className={`text-[11px] ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                    Gate, stock, wastage, and biometric checks are within threshold.
                  </p>
                </div>
              ) : (
                <div className={`divide-y flex-1 flex flex-col ${isKiosk ? "divide-slate-800" : "divide-border/50"}`}>
                  {data.alerts.slice(0, 5).map((alert) => (
                    <AlertRow key={alert.id} alert={alert} isKiosk={isKiosk} />
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Recent Controlled Docs & Audit Feed */}
          <Card className={`flex-1 min-h-0 flex flex-col shadow-xs overflow-hidden ${isKiosk ? "border-slate-800 bg-slate-900 text-slate-100" : "border-border/60 bg-card/90"}`}>
            <div className={`shrink-0 flex items-center justify-between border-b px-3.5 py-1.5 ${isKiosk ? "border-slate-800" : "border-border/60"}`}>
              <div className="flex items-center gap-2 min-w-0">
                <FileCheck2 className={`h-4 w-4 shrink-0 ${isKiosk ? "text-sky-400" : "text-sky-600"}`} />
                <h2 className={`text-xs sm:text-sm font-semibold truncate ${isKiosk ? "text-white" : "text-foreground"}`}>
                  Recent Docs &amp; Audit
                </h2>
                {data.visibleSections.documents && data.documents && (
                  <span className={`hidden sm:inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums shrink-0 ${isKiosk ? "bg-sky-500/20 text-sky-300" : "bg-sky-500/10 text-sky-700"}`}>
                    {data.documents.issuedToday} today
                  </span>
                )}
              </div>

              {hasFeedTabs && (
                <div className={`inline-flex rounded-md border p-0.5 text-[10px] ${isKiosk ? "border-slate-700 bg-slate-800" : "border-border/60 bg-muted/40"}`}>
                  {(["ALL", "DOC", "LOG"] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFeedFilter(tab)}
                      className={`px-1.5 py-0.5 rounded font-medium cursor-pointer ${
                        feedFilter === tab
                          ? isKiosk ? "bg-slate-700 text-white shadow-2xs" : "bg-background text-foreground shadow-2xs"
                          : isKiosk ? "text-slate-400 hover:text-white" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {tab === "ALL" ? "All" : tab === "DOC" ? "Docs" : "Logs"}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden">
              {visibleFeed.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center px-4 py-4 text-center">
                  <ScrollText className={`h-5 w-5 mb-1 ${isKiosk ? "text-slate-500" : "text-muted-foreground"}`} />
                  <p className={`text-xs ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
                    No recent documents or audit notices to display.
                  </p>
                </div>
              ) : (
                <div className={`divide-y flex-1 flex flex-col ${isKiosk ? "divide-slate-800" : "divide-border/50"}`}>
                  {visibleFeed.map((item) => (
                    <FeedRow key={`${item.kind}-${item.id}`} item={item} isKiosk={isKiosk} />
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      <DocumentQrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </div>
  );
}

function AlertRow({ alert, isKiosk = false }: { alert: DashboardAlertItem; isKiosk?: boolean }) {
  return (
    <Link
      href={alert.href}
      className={`flex items-center justify-between gap-2 px-3.5 py-1.5 transition-colors ${isKiosk ? "hover:bg-slate-800/70" : "hover:bg-muted/40"}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-tight ${
            alert.severity === "CRITICAL"
              ? isKiosk ? "bg-rose-500/25 text-rose-300" : "bg-rose-500/15 text-rose-700"
              : alert.severity === "WARN"
                ? isKiosk ? "bg-amber-500/25 text-amber-300" : "bg-amber-500/15 text-amber-700"
                : isKiosk ? "bg-blue-500/25 text-blue-300" : "bg-blue-500/15 text-blue-700"
          }`}
        >
          {alert.badge}
        </span>
        <div className="min-w-0">
          <p className={`text-xs font-medium truncate ${isKiosk ? "text-slate-100" : "text-foreground"}`}>{alert.title}</p>
          <p className={`text-[11px] truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>{alert.detail}</p>
        </div>
      </div>
      <ArrowRight className={`h-3.5 w-3.5 shrink-0 ${isKiosk ? "text-slate-500" : "text-muted-foreground/60"}`} />
    </Link>
  );
}

function FeedRow({ item, isKiosk = false }: { item: RecentFeedItem; isKiosk?: boolean }) {
  return (
    <Link
      href={item.href}
      className={`flex items-center justify-between gap-2 px-3.5 py-1.5 transition-colors ${isKiosk ? "hover:bg-slate-800/70" : "hover:bg-muted/40"}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            item.badge === "RETRACTED" || item.badge === "ERROR" || item.badge === "CRITICAL"
              ? isKiosk ? "bg-rose-500/25 text-rose-300" : "bg-rose-500/15 text-rose-700"
              : item.badge === "PDF"
                ? isKiosk ? "bg-emerald-500/25 text-emerald-300" : "bg-emerald-500/15 text-emerald-700"
                : item.kind === "DOC"
                  ? isKiosk ? "bg-sky-500/25 text-sky-300" : "bg-sky-500/15 text-sky-700"
                  : isKiosk ? "bg-slate-700 text-slate-200" : "bg-slate-500/15 text-slate-700"
          }`}
        >
          {item.badge}
        </span>
        <div className="min-w-0">
          <p className={`text-xs font-medium truncate ${isKiosk ? "text-slate-100" : "text-foreground"}`}>{item.title}</p>
          <p className={`text-[11px] truncate ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>{item.subtitle}</p>
        </div>
      </div>
      <span className={`shrink-0 text-[10px] font-medium tabular-nums ${isKiosk ? "text-slate-400" : "text-muted-foreground"}`}>
        {formatRelativeTime(item.timestamp)}
      </span>
    </Link>
  );
}

function RoleFocusedSummary({
  title,
  href,
  linkLabel,
  rows,
}: {
  title: string;
  href: string;
  linkLabel: string;
  rows: Array<{ label: string; value: string }>;
}) {
  return (
    <>
      <div className="shrink-0 flex items-center justify-between border-b border-border/60 px-3.5 py-2">
        <h2 className="text-xs sm:text-sm font-semibold text-foreground">{title}</h2>
        <Link
          href={href}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          {linkLabel} <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
      <div className="flex-1 divide-y divide-border/50 flex flex-col justify-center">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between px-3.5 py-2 text-xs">
            <span className="text-muted-foreground truncate">{r.label}</span>
            <span className="font-semibold text-foreground tabular-nums ml-2">{r.value}</span>
          </div>
        ))}
      </div>
    </>
  );
}
