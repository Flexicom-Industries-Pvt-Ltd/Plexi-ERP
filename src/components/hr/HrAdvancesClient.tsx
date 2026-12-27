"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Wallet,
  Plus,
  Printer,
  FileDown,
  Download,
  RefreshCw,
  CheckCircle2,
  Maximize2,
  Minimize2,
  Clock,
  IndianRupee,
  Landmark,
  Banknote,
  FileCheck2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  exportHrExcel,
  generateAdvanceRequisitionSlipHtml,
  generateHrReportHtml,
  printOrSaveHrHtml,
} from "@/lib/hr/hr-export-print";
import {
  HrCountBadge,
  HrEmployeeIdentity,
  HrPageHeader,
  HrPageShell,
  HrSearchInput,
  HrStatCard,
  HrStatusPill,
  hrSelectClassName,
  type HrAccentTone,
} from "./HrUiPrimitives";

interface AdvanceReq {
  id: string;
  entryNo: string;
  month: string;
  requestDate: string;
  cutoffDate: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  designation?: string | null;
  againstType: string;
  billNo?: string | null;
  reason?: string | null;
  attendanceDays: number;
  payableTillCutoff: number;
  eligibleAmount: number;
  amountRequested: number;
  amountApproved: number;
  paymentMode: "BANK" | "CASH" | "CHEQUE";
  deductMonth: string;
  status: string;
  deptInchargeRemark?: string | null;
  deptInchargeBy?: string | null;
  hrRemark?: string | null;
  hrBy?: string | null;
  accountantRemark?: string | null;
  accountantBy?: string | null;
  commercialRemark?: string | null;
  sanctionBy?: string | null;
  bankName?: string | null;
  ifscCode?: string | null;
  bankAccountNo?: string | null;
}

interface EligibilityRow {
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  category: string;
  payType: string;
  baseSalary: number;
  attendanceDays: number;
  payableTillCutoff: number;
  eligibleAmount: number;
  defaultPaymentMode: "BANK" | "CASH" | "CHEQUE";
}

const STATUS_META: Record<string, { label: string; tone: HrAccentTone; step: number }> = {
  PENDING: { label: "Pending", tone: "slate", step: 0 },
  DEPT_RECOMMENDED: { label: "Dept Rec.", tone: "sky", step: 1 },
  HR_REVIEWED: { label: "HR Reviewed", tone: "indigo", step: 2 },
  ACCOUNTS_VERIFIED: { label: "Accts Verified", tone: "amber", step: 3 },
  SANCTIONED: { label: "Sanctioned", tone: "emerald", step: 4 },
  PAID: { label: "Paid", tone: "emerald", step: 5 },
  REJECTED: { label: "Rejected", tone: "rose", step: -1 },
};

const PIPELINE_STEPS = [
  { key: "DEPT_RECOMMENDED", short: "Dept" },
  { key: "HR_REVIEWED", short: "HR" },
  { key: "ACCOUNTS_VERIFIED", short: "Accts" },
  { key: "SANCTIONED", short: "Sanction" },
];

export function HrAdvancesClient() {
  const { canCreate, canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date()
  );
  const [month, setMonth] = useState(todayStr.slice(0, 7));
  const [cutoffDate, setCutoffDate] = useState(todayStr);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  const [requests, setRequests] = useState<AdvanceReq[]>([]);
  const [eligibility, setEligibility] = useState<EligibilityRow[]>([]);
  const [kpis, setKpis] = useState({
    totalRequests: 0,
    pendingCount: 0,
    totalRequested: 0,
    totalApproved: 0,
    bankApproved: 0,
    cashApproved: 0,
  });
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [empCode, setEmpCode] = useState("");
  const [againstType, setAgainstType] = useState<"ADVANCE" | "BILL_NO">("ADVANCE");
  const [billNo, setBillNo] = useState("");
  const [reason, setReason] = useState("Monthly Salary Advance");
  const [daysOverride, setDaysOverride] = useState("");
  const [amountReq, setAmountReq] = useState("");
  const [payMode, setPayMode] = useState<"BANK" | "CASH" | "CHEQUE">("BANK");

  const [reviewOpen, setReviewOpen] = useState(false);
  const [activeReq, setActiveReq] = useState<AdvanceReq | null>(null);
  const [reviewStatus, setReviewStatus] = useState("SANCTIONED");
  const [reviewApprovedAmt, setReviewApprovedAmt] = useState("0");
  const [reviewMode, setReviewMode] = useState<"BANK" | "CASH" | "CHEQUE">("BANK");
  const [deptRemark, setDeptRemark] = useState("");
  const [hrRemark, setHrRemark] = useState("");
  const [accRemark, setAccRemark] = useState("");
  const [commRemark, setCommRemark] = useState("");
  const [savingReview, setSavingReview] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !createOpen && !reviewOpen) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, createOpen, reviewOpen]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/hr/advances", window.location.origin);
      url.searchParams.set("month", month);
      url.searchParams.set("cutoffDate", cutoffDate);
      if (statusFilter !== "ALL") url.searchParams.set("status", statusFilter);
      if (search.trim()) url.searchParams.set("search", search.trim());
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json.data ?? json;
        setRequests(d.requests || []);
        setEligibility(d.eligibility || []);
        if (d.kpis) setKpis(d.kpis);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load advances");
    } finally {
      setLoading(false);
    }
  }, [month, cutoffDate, statusFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedEmpPreview = useMemo(() => {
    const found = eligibility.find((e) => e.employeeCode === empCode);
    if (!found) return null;
    const days = daysOverride !== "" ? Number(daysOverride) || 0 : found.attendanceDays;
    const rate = found.payType === "MONTHLY" ? found.baseSalary / 26 : found.baseSalary;
    const payable = Math.round(rate * days);
    const eligible = Math.round(payable * 0.2);
    return { ...found, effectiveDays: days, payable, eligible };
  }, [eligibility, empCode, daysOverride]);

  const openCreateModal = () => {
    const first = eligibility[0];
    setEmpCode(first?.employeeCode || "");
    setPayMode(first?.defaultPaymentMode || "BANK");
    setDaysOverride("");
    setAmountReq("");
    setReason("Monthly Salary Advance");
    setAgainstType("ADVANCE");
    setBillNo("");
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empCode || !amountReq) return;
    setCreating(true);
    try {
      const res = await fetch("/api/hr/advances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeCode: empCode,
          requestDate: todayStr,
          cutoffDate,
          againstType,
          billNo: againstType === "BILL_NO" ? billNo.trim() : null,
          reason: reason.trim(),
          ...(daysOverride !== "" ? { attendanceDaysOverride: Number(daysOverride) } : {}),
          amountRequested: Number(amountReq),
          paymentMode: payMode,
          deductMonth: month,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to create requisition");
      }
      toast.success(json?.data?.message || "Payment requisition created");
      setCreateOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to create requisition");
    } finally {
      setCreating(false);
    }
  };

  const openReviewModal = (req: AdvanceReq) => {
    setActiveReq(req);
    setReviewStatus(
      req.status === "PENDING"
        ? "DEPT_RECOMMENDED"
        : req.status === "SANCTIONED"
        ? "PAID"
        : "SANCTIONED"
    );
    setReviewApprovedAmt(String(req.amountApproved || req.eligibleAmount || req.amountRequested));
    setReviewMode(req.paymentMode);
    setDeptRemark(req.deptInchargeRemark || "");
    setHrRemark(req.hrRemark || "");
    setAccRemark(req.accountantRemark || "");
    setCommRemark(req.commercialRemark || "");
    setReviewOpen(true);
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReq) return;
    setSavingReview(true);
    try {
      const res = await fetch("/api/hr/advances", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeReq.id,
          status: reviewStatus,
          amountApproved: Number(reviewApprovedAmt) || 0,
          paymentMode: reviewMode,
          deptInchargeRemark: deptRemark.trim() || null,
          hrRemark: hrRemark.trim() || null,
          accountantRemark: accRemark.trim() || null,
          commercialRemark: commRemark.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Approval update failed");
      }
      toast.success(`Updated requisition ${activeReq.entryNo} -> ${reviewStatus}`);
      setReviewOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Update failed");
    } finally {
      setSavingReview(false);
    }
  };

  const handleSlipPrintOrPdf = async (req: AdvanceReq, mode: "print" | "pdf") => {
    const html = generateAdvanceRequisitionSlipHtml({
      ...req,
      requestDate: req.requestDate.slice(0, 10),
    });
    await printOrSaveHrHtml(
      mode,
      html,
      `Payment Requisition ${req.entryNo}`,
      `FLEXICOM_${req.entryNo}`
    );
  };

  const buildSheetExportOpts = () => ({
    title: `Advance Request Register — ${month}`,
    subtitle: `Cutoff: ${cutoffDate} | Total Approved: Rs ${kpis.totalApproved.toLocaleString("en-IN")}`,
    fileName: `FLEXICOM_HR_ADVANCE_${month}`,
    headers: [
      "Entry No",
      "ID No",
      "Name",
      "Designation",
      "Attd Days",
      "Payable Till Cutoff",
      "20% Eligible",
      "Requested",
      "Approved",
      "Mode",
      "Bank Name",
      "IFSC",
      "A/c No",
      "Status",
    ],
    rows: requests.map((r) => [
      r.entryNo,
      r.employeeCode,
      r.employeeName,
      r.designation || r.department,
      r.attendanceDays,
      r.payableTillCutoff,
      r.eligibleAmount,
      r.amountRequested,
      r.amountApproved,
      r.paymentMode,
      r.bankName || "—",
      r.ifscCode || "—",
      r.bankAccountNo || "—",
      r.status,
    ]),
    kpis: [
      { label: "Total Requests", value: kpis.totalRequests },
      { label: "Total Requested", value: `Rs ${kpis.totalRequested.toLocaleString("en-IN")}` },
      { label: "Total Approved", value: `Rs ${kpis.totalApproved.toLocaleString("en-IN")}` },
      { label: "Bank Payout", value: `Rs ${kpis.bankApproved.toLocaleString("en-IN")}` },
      { label: "Cash Payout", value: `Rs ${kpis.cashApproved.toLocaleString("en-IN")}` },
    ],
    orientation: "landscape" as const,
  });

  return (
    <HrPageShell expanded={expanded}>
      <HrPageHeader
        icon={Wallet}
        eyebrow="Payment Requisitions"
        title="Advance & Payment Slips"
        badge={<HrCountBadge>{requests.length} slips</HrCountBadge>}
        actions={
          <>
            <Button
              variant={expanded ? "default" : "outline"}
              size="sm"
              onClick={() => setExpanded((v) => !v)}
              className={`h-8 rounded-xl text-xs ${
                expanded
                  ? "bg-slate-900 text-white hover:bg-slate-800"
                  : "border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
              }`}
            >
              {expanded ? (
                <Minimize2 className="h-3.5 w-3.5 mr-1.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5 mr-1.5" />
              )}
              {expanded ? "Exit Fullscreen (Esc)" : "Expand"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportHrExcel(buildSheetExportOpts())}
              className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
            >
              <Download className="h-3.5 w-3.5 mr-1.5 text-emerald-600" /> Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                printOrSaveHrHtml(
                  "pdf",
                  generateHrReportHtml(buildSheetExportOpts()),
                  "Advance Register",
                  `FLEXICOM_HR_ADVANCE_${month}`
                )
              }
              className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
            >
              <FileDown className="h-3.5 w-3.5 mr-1.5 text-sky-600" /> PDF
            </Button>
            {canCreate && (
              <Button
                size="sm"
                onClick={openCreateModal}
                className="h-8 rounded-xl text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-xs"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> New Requisition
              </Button>
            )}
          </>
        }
      />

      {!expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 shrink-0">
          <HrStatCard label="Requisitions" value={kpis.totalRequests} icon={FileCheck2} tone="slate" />
          <HrStatCard label="Pending Review" value={kpis.pendingCount} icon={Clock} tone="amber" />
          <HrStatCard
            label="Requested"
            value={`Rs ${kpis.totalRequested.toLocaleString("en-IN")}`}
            icon={IndianRupee}
            tone="sky"
          />
          <HrStatCard
            label="Approved"
            value={`Rs ${kpis.totalApproved.toLocaleString("en-IN")}`}
            icon={CheckCircle2}
            tone="emerald"
          />
          <HrStatCard
            label="Bank Payout"
            value={`Rs ${kpis.bankApproved.toLocaleString("en-IN")}`}
            icon={Landmark}
            tone="indigo"
          />
          <HrStatCard
            label="Cash Payout"
            value={`Rs ${kpis.cashApproved.toLocaleString("en-IN")}`}
            icon={Banknote}
            tone="violet"
          />
        </div>
      )}

      {/* Control Toolbar */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 w-40 rounded-xl text-xs bg-slate-50/70 border-slate-200/80 font-medium"
          />
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[11px] font-medium text-slate-400">Cutoff:</span>
            <Input
              type="date"
              value={cutoffDate}
              onChange={(e) => setCutoffDate(e.target.value)}
              className="h-9 w-36 rounded-xl text-xs bg-slate-50/70 border-slate-200/80 font-mono"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={hrSelectClassName}
          >
            <option value="ALL">All Approval Stages</option>
            <option value="PENDING">Pending</option>
            <option value="DEPT_RECOMMENDED">Dept Recommended</option>
            <option value="HR_REVIEWED">HR Reviewed</option>
            <option value="ACCOUNTS_VERIFIED">Accounts Verified</option>
            <option value="SANCTIONED">Sanctioned</option>
            <option value="PAID">Paid</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <HrSearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search slip, ID, name..."
            className="w-52 sm:w-60"
          />
          <Button
            variant="outline"
            size="icon"
            onClick={loadData}
            className="h-9 w-9 rounded-xl border-slate-200/80 bg-white hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-slate-600 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Register Table */}
      <div
        className={`${
          expanded ? "flex-1 min-h-0" : "max-h-[64vh]"
        } rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col`}
      >
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading Payment Requisitions...</div>
        ) : requests.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No advance requisitions recorded for {month}.
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                <tr>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Slip No</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Employee</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">Days / Payable</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">20% Cap</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">Requested / Appr.</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Disbursement</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Approval Stage</th>
                  <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.map((r) => {
                  const meta = STATUS_META[r.status] || STATUS_META.PENDING;
                  return (
                    <tr key={r.id} className="group hover:bg-sky-50/35 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-bold text-slate-900">{r.entryNo}</div>
                        <div className="text-[10.5px] text-slate-400">{r.requestDate.slice(0, 10)}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <HrEmployeeIdentity
                          code={r.employeeCode}
                          name={r.employeeName}
                          subtitle={`${r.department} • Deduct: ${r.deductMonth}`}
                        />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-800">{r.attendanceDays}d</div>
                        <div className="text-[10.5px] text-slate-400">
                          Rs {r.payableTillCutoff.toLocaleString("en-IN")}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-sky-700 tabular-nums">
                        Rs {r.eligibleAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-slate-500">Req: Rs {r.amountRequested.toLocaleString("en-IN")}</div>
                        <div className="font-bold text-emerald-700">
                          Appr: Rs {r.amountApproved.toLocaleString("en-IN")}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-[11px]">
                        <div className="font-semibold text-slate-800">{r.paymentMode}</div>
                        {r.bankAccountNo && (
                          <div className="font-mono text-[10.5px] text-slate-400">{r.bankAccountNo}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="space-y-1">
                          <HrStatusPill label={meta.label} tone={meta.tone} />
                          {meta.step >= 0 && (
                            <div className="flex items-center gap-1 pl-0.5">
                              {PIPELINE_STEPS.map((st, idx) => (
                                <span
                                  key={st.key}
                                  title={st.short}
                                  className={`h-1.5 w-3.5 rounded-full transition-colors ${
                                    meta.step >= idx + 1 ? "bg-emerald-500" : "bg-slate-200"
                                  }`}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Print Slip"
                            onClick={() => handleSlipPrintOrPdf(r, "print")}
                            className="h-7 w-7 rounded-lg text-slate-500 hover:text-slate-900"
                          >
                            <Printer className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Save Slip PDF"
                            onClick={() => handleSlipPrintOrPdf(r, "pdf")}
                            className="h-7 w-7 rounded-lg text-slate-500 hover:text-sky-700"
                          >
                            <FileDown className="h-3.5 w-3.5" />
                          </Button>
                          {canUpdate && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openReviewModal(r)}
                              className="h-7 rounded-lg text-[11px] px-2.5 border-slate-200/80 bg-white hover:bg-slate-50"
                            >
                              <CheckCircle2 className="h-3 w-3 mr-1 text-emerald-600" /> Sign-Off
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* New Payment Requisition Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] p-0 rounded-2xl border-slate-200/80 shadow-2xl overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              New Payment Requisition
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="p-6 space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Employee *</label>
              <select
                value={empCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setEmpCode(code);
                  const found = eligibility.find((x) => x.employeeCode === code);
                  if (found) setPayMode(found.defaultPaymentMode);
                }}
                className={`w-full ${hrSelectClassName}`}
                required
              >
                {eligibility.map((e) => (
                  <option key={e.employeeCode} value={e.employeeCode}>
                    {e.employeeCode} — {e.name} ({e.designation})
                  </option>
                ))}
              </select>
            </div>

            {selectedEmpPreview && (
              <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl border border-sky-200/80 bg-sky-50/60">
                <div>
                  <span className="text-[10.5px] font-medium text-slate-500 block">
                    Attendance ({cutoffDate})
                  </span>
                  <span className="font-mono font-bold text-sm text-slate-900">
                    {selectedEmpPreview.effectiveDays} days
                  </span>
                </div>
                <div>
                  <span className="text-[10.5px] font-medium text-slate-500 block">
                    Earned Till Cutoff
                  </span>
                  <span className="font-mono font-bold text-sm text-slate-900">
                    Rs {selectedEmpPreview.payable.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] text-sky-800 font-semibold block">
                      20% Eligible Cap
                    </span>
                    <span className="font-mono font-bold text-sm text-sky-900">
                      Rs {selectedEmpPreview.eligible.toLocaleString("en-IN")}
                    </span>
                  </div>
                  {selectedEmpPreview.eligible > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setAmountReq(String(selectedEmpPreview.eligible))}
                      className="h-7 rounded-lg text-[11px] px-2.5 bg-white border-sky-200 hover:bg-sky-100/50"
                    >
                      Use Max
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Against</label>
                <select
                  value={againstType}
                  onChange={(e) => setAgainstType(e.target.value as "ADVANCE" | "BILL_NO")}
                  className={`w-full ${hrSelectClassName}`}
                >
                  <option value="ADVANCE">Salary Advance</option>
                  <option value="BILL_NO">Bill No.</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Payment Mode</label>
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as "BANK" | "CASH" | "CHEQUE")}
                  className={`w-full ${hrSelectClassName}`}
                >
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Days Override</label>
                <Input
                  type="number"
                  step="0.01"
                  placeholder="Auto from punches"
                  value={daysOverride}
                  onChange={(e) => setDaysOverride(e.target.value)}
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            {againstType === "BILL_NO" && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Bill Number</label>
                <Input
                  value={billNo}
                  onChange={(e) => setBillNo(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Amount Requested (Rs) *
                </label>
                <Input
                  type="number"
                  min="1"
                  value={amountReq}
                  onChange={(e) => setAmountReq(e.target.value)}
                  required
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Reason</label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-slate-100 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                className="h-9 px-4 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creating}
                className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {creating ? "Submitting..." : "Create Requisition"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 4-Stage Visual Sign-off Modal */}
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] p-0 rounded-2xl border-slate-200/80 shadow-2xl overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              Sign-Off — {activeReq?.entryNo} ({activeReq?.employeeName})
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Requested: Rs {activeReq?.amountRequested.toLocaleString("en-IN")} • 20% Eligible Cap: Rs{" "}
              {activeReq?.eligibleAmount.toLocaleString("en-IN")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveReview} className="p-6 space-y-4 text-xs">
            {/* Visual Approval Pipeline Bar */}
            <div className="grid grid-cols-4 gap-2 p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60">
              {PIPELINE_STEPS.map((st, idx) => {
                const currentStep = STATUS_META[reviewStatus]?.step ?? 0;
                const active = currentStep >= idx + 1;
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setReviewStatus(st.key)}
                    className={`rounded-lg py-1.5 px-2 text-center border transition-all cursor-pointer ${
                      active
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold"
                        : "bg-white border-slate-200/70 text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <div className="text-[10px] uppercase tracking-wider opacity-70">
                      Stage {idx + 1}
                    </div>
                    <div>{st.short}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Approval Stage</label>
                <select
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value)}
                  className={`w-full ${hrSelectClassName}`}
                >
                  <option value="DEPT_RECOMMENDED">Dept Recommended</option>
                  <option value="HR_REVIEWED">HR Reviewed</option>
                  <option value="ACCOUNTS_VERIFIED">Accounts Verified</option>
                  <option value="SANCTIONED">Sanctioned</option>
                  <option value="PAID">Mark Paid</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Approved Amount (Rs)
                </label>
                <Input
                  type="number"
                  value={reviewApprovedAmt}
                  onChange={(e) => setReviewApprovedAmt(e.target.value)}
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Payment Mode</label>
                <select
                  value={reviewMode}
                  onChange={(e) => setReviewMode(e.target.value as "BANK" | "CASH" | "CHEQUE")}
                  className={`w-full ${hrSelectClassName}`}
                >
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Dept In-Charge Recommendation
                </label>
                <Input
                  value={deptRemark}
                  onChange={(e) => setDeptRemark(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Remarks (HR &amp; Admin)
                </label>
                <Input
                  value={hrRemark}
                  onChange={(e) => setHrRemark(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Remarks (Accountants)
                </label>
                <Input
                  value={accRemark}
                  onChange={(e) => setAccRemark(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Remarks (Commercial / Sanction)
                </label>
                <Input
                  value={commRemark}
                  onChange={(e) => setCommRemark(e.target.value)}
                  className="h-9 rounded-xl text-xs"
                />
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-slate-100 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewOpen(false)}
                className="h-9 px-4 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingReview}
                className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {savingReview ? "Saving..." : "Save Sign-Off"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </HrPageShell>
  );
}
