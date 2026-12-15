"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { format, subDays } from "date-fns";
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Filter,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { unwrapApiData } from "@/lib/api-client-utils";
import type {
  ApprovalQueueItem,
  ApprovalQueueResponse,
} from "@/services/production-approvals.service";

interface ApprovedRegisterClientProps {
  initialData: ApprovalQueueResponse;
  initialDateFrom: string;
  initialDateTo: string;
}

type DatePreset = "TODAY" | "7D" | "30D" | "ALL" | "CUSTOM";

function formatApprovedTimestamp(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return format(d, "dd MMM yyyy, hh:mm a");
}

export function ApprovedRegisterClient({
  initialData,
  initialDateFrom,
  initialDateTo,
}: ApprovedRegisterClientProps) {
  const [data, setData] = useState<ApprovalQueueResponse>(initialData);
  const [sectionFilter, setSectionFilter] = useState<string>("ALL");
  const [sheetTypeFilter, setSheetTypeFilter] = useState<string>("ALL");
  const [dateFrom, setDateFrom] = useState<string>(initialDateFrom);
  const [dateTo, setDateTo] = useState<string>(initialDateTo);
  const [preset, setPreset] = useState<DatePreset>("30D");
  const [search, setSearch] = useState<string>("");
  const [loading, setLoading] = useState(false);

  const [reopenTarget, setReopenTarget] = useState<ApprovalQueueItem | null>(null);
  const [reopenRemarks, setReopenRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const availableSheetTypes = useMemo(() => {
    if (sectionFilter === "ALL") return data.sheetTypes;
    return data.sheetTypes.filter((s) => s.sectionModule === sectionFilter);
  }, [data.sheetTypes, sectionFilter]);

  const fetchRegister = useCallback(
    async (
      nextSection: string,
      nextSheetType: string,
      nextFrom: string,
      nextTo: string
    ) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          status: "APPROVED",
          limit: "80",
        });
        if (nextSection !== "ALL") params.set("section", nextSection);
        if (nextSheetType !== "ALL") params.set("sheetType", nextSheetType);
        if (nextFrom) params.set("dateFrom", nextFrom);
        if (nextTo) params.set("dateTo", nextTo);

        const res = await fetch(`/api/production/approvals?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || "Failed to load approved register");
        }
        const next = unwrapApiData<ApprovalQueueResponse>(json);
        if (next) setData(next);
      } catch (err: any) {
        toast.error(err?.message || "Failed to refresh approved register");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const handlePreset = (nextPreset: Exclude<DatePreset, "CUSTOM">) => {
    const todayStr = format(new Date(), "yyyy-MM-dd");
    let nextFrom = "";
    let nextTo = "";
    if (nextPreset === "TODAY") {
      nextFrom = todayStr;
      nextTo = todayStr;
    } else if (nextPreset === "7D") {
      nextFrom = format(subDays(new Date(), 6), "yyyy-MM-dd");
      nextTo = todayStr;
    } else if (nextPreset === "30D") {
      nextFrom = format(subDays(new Date(), 29), "yyyy-MM-dd");
      nextTo = todayStr;
    }
    setPreset(nextPreset);
    setDateFrom(nextFrom);
    setDateTo(nextTo);
    void fetchRegister(sectionFilter, sheetTypeFilter, nextFrom, nextTo);
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.items;
    return data.items.filter(
      (item) =>
        item.sectionLabel.toLowerCase().includes(q) ||
        item.sheetLabel.toLowerCase().includes(q) ||
        item.shiftName.toLowerCase().includes(q) ||
        item.preparedBy.toLowerCase().includes(q) ||
        (item.approvedBy || "").toLowerCase().includes(q) ||
        (item.machineNo || "").toLowerCase().includes(q) ||
        (item.remarks || "").toLowerCase().includes(q) ||
        item.date.includes(q)
    );
  }, [data.items, search]);

  const distinctLinesCount = useMemo(() => {
    return new Set(filteredItems.map((i) => i.sectionModule)).size;
  }, [filteredItems]);

  const handleExportExcel = async () => {
    if (filteredItems.length === 0) {
      toast.info("No approved records match the current filters.");
      return;
    }
    try {
      const XLSX = await import("xlsx");
      const rows = filteredItems.map((item) => ({
        Date: item.date,
        Shift: item.shiftName,
        Machine: item.machineNo || "-",
        Line: item.sectionLabel,
        Sheet: item.sheetLabel,
        "Prepared By": item.preparedBy,
        "Approved By": item.approvedBy || "Supervisor",
        "Approved At": formatApprovedTimestamp(item.approvedAt) || formatApprovedTimestamp(item.updatedAt) || "-",
        "Primary Output": item.primaryMetric,
        "Secondary Output": item.secondaryMetric,
        Remarks: item.remarks || "-",
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = [
        { wch: 12 },
        { wch: 14 },
        { wch: 16 },
        { wch: 18 },
        { wch: 24 },
        { wch: 20 },
        { wch: 20 },
        { wch: 22 },
        { wch: 20 },
        { wch: 22 },
        { wch: 28 },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Approved Register");
      const suffix = dateFrom || dateTo ? `${dateFrom || "start"}_to_${dateTo || "today"}` : "all";
      XLSX.writeFile(wb, `Flexicom_Approved_Register_${suffix}.xlsx`);
      toast.success(`Exported ${filteredItems.length} approved sheets`);
    } catch {
      toast.error("Failed to generate Excel export");
    }
  };

  const handleConfirmReopen = async () => {
    if (!reopenTarget) return;
    if (reopenRemarks.trim().length < 3) {
      toast.error("Please enter a short reason for reopening (minimum 3 characters).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/production/approvals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sheetType: reopenTarget.sheetType,
          id: reopenTarget.id,
          decision: "RETURN_TO_DRAFT",
          remarks: reopenRemarks.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to reopen sheet");
      }
      toast.success(
        `Unlocked ${reopenTarget.sectionLabel} — ${reopenTarget.sheetLabel} back to DRAFT`
      );
      setReopenTarget(null);
      setReopenRemarks("");
      await fetchRegister(sectionFilter, sheetTypeFilter, dateFrom, dateTo);
    } catch (err: any) {
      toast.error(err?.message || "Failed to return sheet to draft");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3.5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              Approved Production Register
            </h1>
            <p className="text-xs text-slate-500">
              Permanent audit log of locked shift sign-offs across all{" "}
              {data.sheetTypes.length} production sheets
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/production/approvals"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100/70 text-xs font-medium transition-colors"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Pending Queue ({data.counts.submitted})
          </Link>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExportExcel()}
            className="h-8 gap-1.5 text-xs cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void fetchRegister(sectionFilter, sheetTypeFilter, dateFrom, dateTo)}
            className="h-8 gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            Showing Approved
          </div>
          <div className="mt-1 text-2xl font-bold text-emerald-800 tabular-nums">
            {filteredItems.length}
          </div>
          <p className="text-[11px] text-emerald-700/80">Matching current filters</p>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Approved Archive
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {data.counts.approved}
          </div>
          <p className="text-[11px] text-slate-500">All-time locked sign-offs</p>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Production Lines
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {distinctLinesCount} / {data.accessibleSections.length}
          </div>
          <p className="text-[11px] text-slate-500">Lines with approved entries</p>
        </div>

        <Link
          href="/dashboard/production/approvals"
          className="block p-3.5 rounded-xl border border-amber-200 bg-amber-50/40 hover:bg-amber-50/80 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-700">
            <span>Awaiting Approval</span>
            <ExternalLink className="h-3 w-3" />
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {data.counts.submitted}
          </div>
          <p className="text-[11px] text-amber-700/80">Review in Pending Queue</p>
        </Link>
      </div>

      {/* Filters & Date Presets */}
      <Card className="p-3.5 border-slate-200 bg-white shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 mr-1">
              <Filter className="h-3.5 w-3.5" />
              Range:
            </span>
            {(
              [
                ["TODAY", "Today"],
                ["7D", "Last 7 Days"],
                ["30D", "Last 30 Days"],
                ["ALL", "All Time"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={preset === key ? "default" : "outline"}
                onClick={() => handlePreset(key)}
                className="h-7 px-2.5 text-[11px] cursor-pointer"
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="text-slate-500 text-[11px]">
              From
              <input
                type="date"
                aria-label="Filter from date"
                value={dateFrom}
                onChange={(e) => {
                  const next = e.target.value;
                  setPreset("CUSTOM");
                  setDateFrom(next);
                  void fetchRegister(sectionFilter, sheetTypeFilter, next, dateTo);
                }}
                className="ml-1.5 h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-slate-900"
              />
            </label>
            <label className="text-slate-500 text-[11px]">
              To
              <input
                type="date"
                aria-label="Filter to date"
                value={dateTo}
                onChange={(e) => {
                  const next = e.target.value;
                  setPreset("CUSTOM");
                  setDateTo(next);
                  void fetchRegister(sectionFilter, sheetTypeFilter, dateFrom, next);
                }}
                className="ml-1.5 h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-slate-900"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-100">
          <select
            aria-label="Filter by production line"
            value={sectionFilter}
            onChange={(e) => {
              const next = e.target.value;
              setSectionFilter(next);
              setSheetTypeFilter("ALL");
              void fetchRegister(next, "ALL", dateFrom, dateTo);
            }}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-900"
          >
            <option value="ALL">All Permitted Lines</option>
            {data.accessibleSections.map((sec) => (
              <option key={sec.module} value={sec.module}>
                {sec.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by sheet type"
            value={sheetTypeFilter}
            onChange={(e) => {
              const next = e.target.value;
              setSheetTypeFilter(next);
              void fetchRegister(sectionFilter, next, dateFrom, dateTo);
            }}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-900"
          >
            <option value="ALL">All Sheet Types</option>
            {availableSheetTypes.map((st) => (
              <option key={st.sheetType} value={st.sheetType}>
                {sectionFilter === "ALL" ? `${st.sectionLabel} — ${st.sheetLabel}` : st.sheetLabel}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search approver, operator, machine, sheet, date, or note..."
              className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50/70 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </Card>

      {/* Register Table */}
      <Card className="border-slate-200 bg-white shadow-xs overflow-hidden">
        {filteredItems.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <Lock className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">
              No approved production sheets found for this filter
            </p>
            <p className="text-xs text-slate-500">
              Expand the date range to All Time or inspect Pending Queue for awaiting sign-offs.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Date & Shift</th>
                  <th className="py-2.5 px-3">Line & Sheet</th>
                  <th className="py-2.5 px-3">Prepared By</th>
                  <th className="py-2.5 px-3">Approved By & At</th>
                  <th className="py-2.5 px-3">Output Summary</th>
                  <th className="py-2.5 px-3">Remarks</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((item) => (
                  <tr
                    key={`${item.sheetType}:${item.id}`}
                    className="hover:bg-slate-50/70 transition-colors"
                  >
                    <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 tabular-nums">
                        {item.date}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.shiftName}
                        {item.machineNo ? ` • ${item.machineNo}` : ""}
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">
                        {item.sectionLabel}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.sheetLabel}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-slate-800">{item.preparedBy}</td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <Lock className="h-3 w-3 shrink-0" />
                        <span>{item.approvedBy || "Supervisor"}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {formatApprovedTimestamp(item.approvedAt) ||
                          formatApprovedTimestamp(item.updatedAt) ||
                          "Locked"}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 tabular-nums">
                        {item.primaryMetric}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {item.secondaryMetric}
                      </div>
                    </td>

                    <td className="py-3 px-3 max-w-[200px]">
                      {item.remarks ? (
                        <span className="text-slate-600 line-clamp-2">{item.remarks}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={item.href}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-[11px] font-medium"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Open
                        </Link>

                        {item.canApprove && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReopenTarget(item);
                              setReopenRemarks("");
                            }}
                            className="h-7 px-2.5 text-amber-700 border-amber-200 hover:bg-amber-50 text-[11px] gap-1 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Return to Draft
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Reopen Confirmation Dialog */}
      <Dialog
        open={Boolean(reopenTarget)}
        onOpenChange={(open) => {
          if (!open && !submitting) setReopenTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Unlock & Return Approved Sheet to Draft
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {reopenTarget
                ? `${reopenTarget.sectionLabel} — ${reopenTarget.sheetLabel} (${reopenTarget.date} • ${reopenTarget.shiftName})`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <label
              htmlFor="reopen-remarks"
              className="text-xs font-medium text-slate-700"
            >
              Reason for unlocking approved sheet *
            </label>
            <textarea
              id="reopen-remarks"
              rows={3}
              value={reopenRemarks}
              onChange={(e) => setReopenRemarks(e.target.value)}
              placeholder="Explain why this approved sheet needs editing..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setReopenTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={submitting}
              onClick={() => void handleConfirmReopen()}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {submitting ? "Unlocking..." : "Unlock & Return to Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
