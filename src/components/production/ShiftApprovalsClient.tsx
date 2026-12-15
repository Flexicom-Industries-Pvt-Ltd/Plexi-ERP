"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  Filter,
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
  ApprovalDecision,
  ApprovalQueueItem,
  ApprovalQueueResponse,
  ApprovalSheetStatusFilter,
} from "@/services/production-approvals.service";

interface ShiftApprovalsClientProps {
  initialData: ApprovalQueueResponse;
}

function statusBadge(status: string) {
  switch (status) {
    case "APPROVED":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "SUBMITTED":
      return "bg-amber-50 text-amber-700 border-amber-200";
    default:
      return "bg-slate-100 text-slate-600 border-slate-200";
  }
}

export function ShiftApprovalsClient({ initialData }: ShiftApprovalsClientProps) {
  const [data, setData] = useState<ApprovalQueueResponse>(initialData);
  const [statusFilter, setStatusFilter] =
    useState<ApprovalSheetStatusFilter>("SUBMITTED");
  const [sectionFilter, setSectionFilter] = useState<string>("ALL");
  const [sheetTypeFilter, setSheetTypeFilter] = useState<string>("ALL");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [loading, setLoading] = useState(false);

  const [reviewTarget, setReviewTarget] = useState<{
    item: ApprovalQueueItem;
    decision: ApprovalDecision;
  } | null>(null);
  const [remarks, setRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const availableSheetTypes = useMemo(() => {
    if (sectionFilter === "ALL") return data.sheetTypes;
    return data.sheetTypes.filter((s) => s.sectionModule === sectionFilter);
  }, [data.sheetTypes, sectionFilter]);

  const fetchQueue = useCallback(
    async (
      nextStatus: ApprovalSheetStatusFilter,
      nextSection: string,
      nextSheetType: string,
      nextDate: string
    ) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ status: nextStatus });
        if (nextSection !== "ALL") params.set("section", nextSection);
        if (nextSheetType !== "ALL") params.set("sheetType", nextSheetType);
        if (nextDate) params.set("date", nextDate);

        const res = await fetch(`/api/production/approvals?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || "Failed to load approval queue");
        }
        const next = unwrapApiData<ApprovalQueueResponse>(json);
        if (next) setData(next);
      } catch (err: any) {
        toast.error(err?.message || "Failed to refresh shift approval queue");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.items;
    return data.items.filter(
      (item) =>
        item.sectionLabel.toLowerCase().includes(q) ||
        item.sheetLabel.toLowerCase().includes(q) ||
        item.shiftName.toLowerCase().includes(q) ||
        item.preparedBy.toLowerCase().includes(q) ||
        (item.machineNo || "").toLowerCase().includes(q) ||
        item.date.includes(q)
    );
  }, [data.items, search]);

  const handleOpenReview = (
    item: ApprovalQueueItem,
    decision: ApprovalDecision
  ) => {
    setReviewTarget({ item, decision });
    setRemarks(item.remarks || "");
  };

  const handleConfirmReview = async () => {
    if (!reviewTarget) return;
    if (
      reviewTarget.decision === "RETURN_TO_DRAFT" &&
      remarks.trim().length < 3
    ) {
      toast.error("Please enter a short reason (minimum 3 characters).");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/production/approvals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sheetType: reviewTarget.item.sheetType,
          id: reviewTarget.item.id,
          decision: reviewTarget.decision,
          remarks: remarks.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to update sheet status");
      }
      toast.success(
        reviewTarget.decision === "APPROVE"
          ? `${reviewTarget.item.sectionLabel} ${reviewTarget.item.sheetLabel} approved`
          : `Returned ${reviewTarget.item.sectionLabel} sheet to DRAFT`
      );
      setReviewTarget(null);
      setRemarks("");
      await fetchQueue(statusFilter, sectionFilter, sheetTypeFilter, dateFilter);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update sheet status");
    } finally {
      setSubmitting(false);
    }
  };

  const writableSectionCount = data.accessibleSections.filter(
    (s) => s.canUpdate
  ).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3.5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <ClipboardCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              Pending Shift Approval Queue
            </h1>
            <p className="text-xs text-slate-500">
              Review, approve, or return submitted shift sheets across all{" "}
              {data.sheetTypes.length} production sheets ({data.accessibleSections.length}{" "}
              lines visible, {writableSectionCount} approvable)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/dashboard/production/approvals/approved"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100/70 text-xs font-medium transition-colors"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Approved Register ({data.counts.approved})
          </Link>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void fetchQueue(statusFilter, sectionFilter, sheetTypeFilter, dateFilter)}
            className="h-8 gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("SUBMITTED");
            void fetchQueue("SUBMITTED", sectionFilter, sheetTypeFilter, dateFilter);
          }}
          className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
            statusFilter === "SUBMITTED"
              ? "border-amber-400 bg-amber-50/60 shadow-xs"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Pending Sign-Off
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">
            {data.counts.submitted}
          </div>
          <p className="text-[11px] text-slate-500">Status: SUBMITTED</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("DRAFT");
            void fetchQueue("DRAFT", sectionFilter, sheetTypeFilter, dateFilter);
          }}
          className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
            statusFilter === "DRAFT"
              ? "border-slate-400 bg-slate-100/70 shadow-xs"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            In Draft
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-800 tabular-nums">
            {data.counts.draft}
          </div>
          <p className="text-[11px] text-slate-500">Awaiting operator submit</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("ALL");
            void fetchQueue("ALL", sectionFilter, sheetTypeFilter, dateFilter);
          }}
          className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
            statusFilter === "ALL"
              ? "border-primary bg-primary/5 shadow-xs"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Tracked
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {data.counts.submitted + data.counts.approved + data.counts.draft}
          </div>
          <p className="text-[11px] text-slate-500">All statuses combined</p>
        </button>

        <Link
          href="/dashboard/production/approvals/approved"
          className="text-left p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50/80 hover:border-emerald-300 transition-all block"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            <span>Approved Register</span>
            <ExternalLink className="h-3 w-3" />
          </div>
          <div className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
            {data.counts.approved}
          </div>
          <p className="text-[11px] text-emerald-700/80">Open signed-off audit log</p>
        </Link>
      </div>

      {/* Filters */}
      <Card className="p-3.5 border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 mr-1">
            <Filter className="h-3.5 w-3.5" />
            Filters:
          </div>

          <select
            aria-label="Filter by production section"
            value={sectionFilter}
            onChange={(e) => {
              const next = e.target.value;
              setSectionFilter(next);
              setSheetTypeFilter("ALL");
              void fetchQueue(statusFilter, next, "ALL", dateFilter);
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
              void fetchQueue(statusFilter, sectionFilter, next, dateFilter);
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

          <input
            type="date"
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => {
              const next = e.target.value;
              setDateFilter(next);
              void fetchQueue(statusFilter, sectionFilter, sheetTypeFilter, next);
            }}
            className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-900"
          />

          {dateFilter && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDateFilter("");
                void fetchQueue(statusFilter, sectionFilter, sheetTypeFilter, "");
              }}
              className="h-9 px-2 text-xs text-slate-500"
            >
              <X className="h-3.5 w-3.5 mr-1" />
              Clear Date
            </Button>
          )}

          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search shift, operator, machine, or sheet type..."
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

      {/* Queue Table */}
      <Card className="border-slate-200 bg-white shadow-xs overflow-hidden">
        {filteredItems.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <FileCheck2 className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">
              No {statusFilter === "ALL" ? "" : statusFilter.toLowerCase()}{" "}
              production sheets found
            </p>
            <p className="text-xs text-slate-500">
              Try changing the status filter, production line, or date.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Date & Shift</th>
                  <th className="py-2.5 px-3">Line & Sheet</th>
                  <th className="py-2.5 px-3">Operator / Prep</th>
                  <th className="py-2.5 px-3">Output Summary</th>
                  <th className="py-2.5 px-3">Status</th>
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
                    <td className="py-3 px-3">
                      <div className="text-slate-800">{item.preparedBy}</div>
                      {item.remarks && (
                        <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                          Note: {item.remarks}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 tabular-nums">
                        {item.primaryMetric}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {item.secondaryMetric}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadge(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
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

                        {item.canApprove && item.status !== "APPROVED" && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleOpenReview(item, "APPROVE")}
                            className="h-7 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Approve
                          </Button>
                        )}

                        {item.canApprove && item.status !== "DRAFT" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              handleOpenReview(item, "RETURN_TO_DRAFT")
                            }
                            className="h-7 px-2.5 text-amber-700 border-amber-200 hover:bg-amber-50 text-[11px] gap-1 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Return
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

      {/* Review Confirmation Dialog */}
      <Dialog
        open={Boolean(reviewTarget)}
        onOpenChange={(open) => {
          if (!open && !submitting) setReviewTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              {reviewTarget?.decision === "APPROVE"
                ? "Approve Production Sheet"
                : "Return Sheet to Draft"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {reviewTarget
                ? `${reviewTarget.item.sectionLabel} — ${reviewTarget.item.sheetLabel} (${reviewTarget.item.date} • ${reviewTarget.item.shiftName})`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <label
              htmlFor="approval-remarks"
              className="text-xs font-medium text-slate-700"
            >
              {reviewTarget?.decision === "RETURN_TO_DRAFT"
                ? "Reason for returning to Draft *"
                : "Approval Note (Optional)"}
            </label>
            <textarea
              id="approval-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={
                reviewTarget?.decision === "RETURN_TO_DRAFT"
                  ? "Specify what needs correction before resubmission..."
                  : "Optional sign-off remark..."
              }
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setReviewTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={submitting}
              onClick={() => void handleConfirmReview()}
              className={
                reviewTarget?.decision === "APPROVE"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-amber-600 hover:bg-amber-700 text-white"
              }
            >
              {submitting
                ? "Saving..."
                : reviewTarget?.decision === "APPROVE"
                  ? "Confirm Approval"
                  : "Return to Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
