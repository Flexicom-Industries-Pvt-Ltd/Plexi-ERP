"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Wallet,
  Plus,
  Search,
  Printer,
  FileDown,
  Download,
  RefreshCw,
  CheckCircle2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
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

const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-slate-100 text-slate-700 border-slate-300",
  DEPT_RECOMMENDED: "bg-sky-100 text-sky-800 border-sky-300",
  HR_REVIEWED: "bg-indigo-100 text-indigo-800 border-indigo-300",
  ACCOUNTS_VERIFIED: "bg-amber-100 text-amber-800 border-amber-300",
  SANCTIONED: "bg-emerald-100 text-emerald-800 border-emerald-300",
  PAID: "bg-emerald-600 text-white border-emerald-700",
  REJECTED: "bg-rose-100 text-rose-800 border-rose-300",
};

export function HrAdvancesClient() {
  const { canCreate, canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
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

  // New requisition modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [empCode, setEmpCode] = useState("");
  const [againstType, setAgainstType] = useState<"ADVANCE" | "BILL_NO">("ADVANCE");
  const [billNo, setBillNo] = useState("");
  const [reason, setReason] = useState("Monthly Salary Advance");
  const [daysOverride, setDaysOverride] = useState("");
  const [amountReq, setAmountReq] = useState("");
  const [payMode, setPayMode] = useState<"BANK" | "CASH" | "CHEQUE">("BANK");

  // Approval stage modal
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
    setReviewStatus(req.status === "PENDING" ? "DEPT_RECOMMENDED" : req.status === "SANCTIONED" ? "PAID" : "SANCTIONED");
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
    await printOrSaveHrHtml(mode, html, `Payment Requisition ${req.entryNo}`, `FLEXICOM_${req.entryNo}`);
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
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Wallet className="h-5 w-5 text-slate-700" />
            Advance Requests &amp; Payment Requisitions
          </h1>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => exportHrExcel(buildSheetExportOpts())} className="h-8 text-xs">
            <Download className="h-3.5 w-3.5 mr-1" /> Excel
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => printOrSaveHrHtml("pdf", generateHrReportHtml(buildSheetExportOpts()), "Advance Register", `FLEXICOM_HR_ADVANCE_${month}`)}
            className="h-8 text-xs"
          >
            <FileDown className="h-3.5 w-3.5 mr-1" /> PDF
          </Button>
          {canCreate && (
            <Button size="sm" onClick={openCreateModal} className="h-8 text-xs bg-slate-900 text-white hover:bg-slate-800">
              <Plus className="h-3.5 w-3.5 mr-1" /> New Requisition
            </Button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Requisitions</p><p className="text-lg font-bold tabular-nums">{kpis.totalRequests}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Pending</p><p className="text-lg font-bold text-amber-700 tabular-nums">{kpis.pendingCount}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Requested</p><p className="text-lg font-bold tabular-nums">Rs {kpis.totalRequested.toLocaleString("en-IN")}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Approved</p><p className="text-lg font-bold text-emerald-700 tabular-nums">Rs {kpis.totalApproved.toLocaleString("en-IN")}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Bank Transfer</p><p className="text-lg font-bold tabular-nums">Rs {kpis.bankApproved.toLocaleString("en-IN")}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Cash Payout</p><p className="text-lg font-bold tabular-nums">Rs {kpis.cashApproved.toLocaleString("en-IN")}</p></Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 w-36 text-xs" />
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Cutoff:</span>
            <Input type="date" value={cutoffDate} onChange={(e) => setCutoffDate(e.target.value)} className="h-8 w-36 text-xs" />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 px-2.5 border border-border rounded-md text-xs bg-background"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="DEPT_RECOMMENDED">Dept Recommended</option>
            <option value="HR_REVIEWED">HR Reviewed</option>
            <option value="ACCOUNTS_VERIFIED">Accounts Verified</option>
            <option value="SANCTIONED">Sanctioned</option>
            <option value="PAID">Paid</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-52">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search slip, ID, name..." className="pl-8 h-8 text-xs" />
          </div>
          <Button variant="outline" size="icon" onClick={loadData} className="h-8 w-8">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Register Table */}
      <Card className="border-border/60 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-muted-foreground">Loading Payment Requisitions...</div>
        ) : requests.length === 0 ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            No advance requisitions for {month}. Click &ldquo;New Requisition&rdquo; to raise a Payment Requisition slip.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="px-3 py-2.5">Slip No</th>
                  <th className="px-3 py-2.5">Employee</th>
                  <th className="px-3 py-2.5 text-right">Days / Payable</th>
                  <th className="px-3 py-2.5 text-right">20% Eligible</th>
                  <th className="px-3 py-2.5 text-right">Requested / Appr.</th>
                  <th className="px-3 py-2.5">Mode / Bank</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {requests.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2">
                      <div className="font-mono font-bold">{r.entryNo}</div>
                      <div className="text-[10px] text-muted-foreground">{r.requestDate.slice(0, 10)}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{r.employeeName} <span className="font-mono text-[11px] text-muted-foreground">({r.employeeCode})</span></div>
                      <div className="text-[11px] text-muted-foreground">{r.department} • Deduct: {r.deductMonth}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div>{r.attendanceDays}d</div>
                      <div className="text-[10px] text-muted-foreground">Rs {r.payableTillCutoff.toLocaleString("en-IN")}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold text-sky-700 tabular-nums">
                      Rs {r.eligibleAmount.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div>Req: Rs {r.amountRequested.toLocaleString("en-IN")}</div>
                      <div className="font-bold text-emerald-700">Appr: Rs {r.amountApproved.toLocaleString("en-IN")}</div>
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      <div className="font-semibold">{r.paymentMode}</div>
                      {r.bankAccountNo && <div className="font-mono text-muted-foreground">{r.bankAccountNo}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className={`text-[10px] ${STATUS_STYLE[r.status] || ""}`}>
                        {r.status.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button variant="ghost" size="icon" title="Print Slip" onClick={() => handleSlipPrintOrPdf(r, "print")} className="h-7 w-7">
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" title="Save Slip PDF" onClick={() => handleSlipPrintOrPdf(r, "pdf")} className="h-7 w-7">
                          <FileDown className="h-3.5 w-3.5" />
                        </Button>
                        {canUpdate && (
                          <Button variant="outline" size="sm" onClick={() => openReviewModal(r)} className="h-7 text-[11px] px-2">
                            <CheckCircle2 className="h-3 w-3 mr-1" /> Sign-Off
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

      {/* New Payment Requisition Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] p-6">
          <DialogHeader className="pb-2 border-b border-border/60">
            <DialogTitle className="text-base font-bold">New Payment Requisition</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 text-xs pt-2">
            <div>
              <label className="block font-medium text-foreground mb-1.5">Employee *</label>
              <select
                value={empCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setEmpCode(code);
                  const found = eligibility.find((x) => x.employeeCode === code);
                  if (found) setPayMode(found.defaultPaymentMode);
                }}
                className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs"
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
              <div className="grid grid-cols-3 gap-3 p-3 rounded-lg border border-sky-200 bg-sky-50/70">
                <div>
                  <span className="text-[11px] text-muted-foreground block">Attendance ({cutoffDate})</span>
                  <span className="font-mono font-bold text-sm">{selectedEmpPreview.effectiveDays} days</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Earned Till Cutoff</span>
                  <span className="font-mono font-bold text-sm">Rs {selectedEmpPreview.payable.toLocaleString("en-IN")}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] text-sky-900 font-semibold block">20% Eligible Cap</span>
                    <span className="font-mono font-bold text-sm text-sky-900">Rs {selectedEmpPreview.eligible.toLocaleString("en-IN")}</span>
                  </div>
                  {selectedEmpPreview.eligible > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setAmountReq(String(selectedEmpPreview.eligible))}
                      className="h-7 text-[11px] px-2 bg-white"
                    >
                      Use Max
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Against</label>
                <select value={againstType} onChange={(e) => setAgainstType(e.target.value as "ADVANCE" | "BILL_NO")} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                  <option value="ADVANCE">Salary Advance</option>
                  <option value="BILL_NO">Bill No.</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Payment Mode</label>
                <select value={payMode} onChange={(e) => setPayMode(e.target.value as "BANK" | "CASH" | "CHEQUE")} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Days Override</label>
                <Input type="number" step="0.01" placeholder="Auto from punches" value={daysOverride} onChange={(e) => setDaysOverride(e.target.value)} className="h-9 text-xs font-mono" />
              </div>
            </div>

            {againstType === "BILL_NO" && (
              <div>
                <label className="block font-medium text-foreground mb-1.5">Bill Number</label>
                <Input value={billNo} onChange={(e) => setBillNo(e.target.value)} className="h-9 text-xs" />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Amount Requested (Rs) *</label>
                <Input type="number" min="1" value={amountReq} onChange={(e) => setAmountReq(e.target.value)} required className="h-9 text-xs font-mono" />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Reason</label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 text-xs" />
              </div>
            </div>

            <DialogFooter className="pt-3 border-t border-border/60 gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="h-9 px-4">Cancel</Button>
              <Button type="submit" disabled={creating} className="h-9 px-5 bg-slate-900 text-white hover:bg-slate-800">
                {creating ? "Submitting..." : "Create Requisition"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 4-Stage Approval Sign-off Modal */}
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] p-6">
          <DialogHeader className="pb-2 border-b border-border/60">
            <DialogTitle className="text-base font-bold">
              Sign-Off — {activeReq?.entryNo} ({activeReq?.employeeName})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Requested: Rs {activeReq?.amountRequested.toLocaleString("en-IN")} | 20% Eligible Cap: Rs {activeReq?.eligibleAmount.toLocaleString("en-IN")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveReview} className="space-y-4 text-xs pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Approval Stage</label>
                <select value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value)} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                  <option value="DEPT_RECOMMENDED">Dept Recommended</option>
                  <option value="HR_REVIEWED">HR Reviewed</option>
                  <option value="ACCOUNTS_VERIFIED">Accounts Verified</option>
                  <option value="SANCTIONED">Sanctioned</option>
                  <option value="PAID">Mark Paid</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Approved Amount (Rs)</label>
                <Input type="number" value={reviewApprovedAmt} onChange={(e) => setReviewApprovedAmt(e.target.value)} className="h-9 text-xs font-mono" />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Payment Mode</label>
                <select value={reviewMode} onChange={(e) => setReviewMode(e.target.value as "BANK" | "CASH" | "CHEQUE")} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div><label className="block font-medium text-foreground mb-1.5">Dept In-Charge Recommendation</label><Input value={deptRemark} onChange={(e) => setDeptRemark(e.target.value)} className="h-9 text-xs" /></div>
              <div><label className="block font-medium text-foreground mb-1.5">Remarks (HR &amp; Admin)</label><Input value={hrRemark} onChange={(e) => setHrRemark(e.target.value)} className="h-9 text-xs" /></div>
              <div><label className="block font-medium text-foreground mb-1.5">Remarks (Accountants)</label><Input value={accRemark} onChange={(e) => setAccRemark(e.target.value)} className="h-9 text-xs" /></div>
              <div><label className="block font-medium text-foreground mb-1.5">Remarks (Commercial / Sanction)</label><Input value={commRemark} onChange={(e) => setCommRemark(e.target.value)} className="h-9 text-xs" /></div>
            </div>
            <DialogFooter className="pt-3 border-t border-border/60 gap-2">
              <Button type="button" variant="outline" onClick={() => setReviewOpen(false)} className="h-9 px-4">Cancel</Button>
              <Button type="submit" disabled={savingReview} className="h-9 px-5 bg-slate-900 text-white hover:bg-slate-800">
                {savingReview ? "Saving..." : "Save Sign-Off"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
