"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Banknote,
  Calculator,
  Download,
  FileDown,
  Lock,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Unlock,
  Maximize2,
  Minimize2,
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
import { exportHrExcel, generateHrReportHtml, printOrSaveHrHtml } from "@/lib/hr/hr-export-print";

interface PayrollRow {
  id: string;
  month: string;
  employeeCode: string;
  employeeName: string;
  designation?: string | null;
  department: string;
  category: string;
  payType: "MONTHLY" | "DAILY";
  baseSalary: number;
  totalWorkHours: number;
  presentDays: number;
  markedDaysCount: number;
  checkDiff: number;
  pDayRate: number;
  pHrsRate: number;
  otHours: number;
  otSalary: number;
  holidayPay: number;
  attendanceIncentive: number;
  prodAllowance: number;
  extraIncentive: number;
  arrear: number;
  grossPayable: number;
  pfEmployee: number;
  esiEmployee: number;
  advanceDeduction: number;
  messDeduction: number;
  messDeductionBr: number;
  otherDeduction: number;
  netPayable: number;
  paymentMode: "BANK" | "CASH" | "CHEQUE";
  paymentStatus: "PENDING" | "BOOKED" | "PAID";
  amountPaid: number;
  paymentDiff: number;
  remarks?: string | null;
  isLocked: boolean;
  bankName?: string | null;
  ifscCode?: string | null;
  bankAccountNo?: string | null;
}

const CATEGORIES = [
  { key: "ALL", label: "Combined Sheet" },
  { key: "WINDER_MAN", label: "Winder Man" },
  { key: "LOOM_OPERATOR", label: "Loom Opt" },
  { key: "TRAINEE_LOOM_OPERATOR", label: "Trainee Loom" },
  { key: "MALE_HELPER", label: "Male Helper" },
  { key: "FEMALE_HELPER", label: "Female Helper" },
  { key: "FLOOR_STAFF", label: "Floor Staff" },
  { key: "OTHER", label: "Other" },
  { key: "LEFT_EMP", label: "Left EMP" },
];

export function HrPayrollClient() {
  const { canCreate, canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [month, setMonth] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7)
  );
  const [category, setCategory] = useState("ALL");
  const [paymentMode, setPaymentMode] = useState("ALL");
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState<PayrollRow[]>([]);
  const [kpis, setKpis] = useState({
    headcount: 0,
    totalGrossPayable: 0,
    totalOtSalary: 0,
    totalDeductions: 0,
    totalNetPayable: 0,
    bankNet: 0,
    cashNet: 0,
    totalPaid: 0,
  });
  const [loading, setLoading] = useState(true);
  const [computing, setComputing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editOpen) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, editOpen]);
  const [activeRow, setActiveRow] = useState<PayrollRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [editForm, setEditForm] = useState({
    holidayPay: "0",
    attendanceIncentive: "0",
    prodAllowance: "0",
    extraIncentive: "0",
    arrear: "0",
    pfEmployee: "0",
    esiEmployee: "0",
    advanceDeduction: "0",
    messDeduction: "0",
    messDeductionBr: "0",
    otherDeduction: "0",
    paymentMode: "BANK",
    paymentStatus: "PENDING",
    amountPaid: "0",
    remarks: "",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/hr/payroll", window.location.origin);
      url.searchParams.set("month", month);
      url.searchParams.set("category", category);
      url.searchParams.set("paymentMode", paymentMode);
      if (search.trim()) url.searchParams.set("search", search.trim());
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json.data ?? json;
        setRecords(d.records || []);
        if (d.kpis) setKpis(d.kpis);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load payroll");
    } finally {
      setLoading(false);
    }
  }, [month, category, paymentMode, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleComputeMonth = async () => {
    setComputing(true);
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Payroll sync failed");
      }
      toast.success(json?.data?.message || `Computed payroll for ${month}`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Compute failed");
    } finally {
      setComputing(false);
    }
  };

  const openEditor = (row: PayrollRow) => {
    setActiveRow(row);
    setEditForm({
      holidayPay: String(row.holidayPay),
      attendanceIncentive: String(row.attendanceIncentive),
      prodAllowance: String(row.prodAllowance),
      extraIncentive: String(row.extraIncentive),
      arrear: String(row.arrear),
      pfEmployee: String(row.pfEmployee),
      esiEmployee: String(row.esiEmployee),
      advanceDeduction: String(row.advanceDeduction),
      messDeduction: String(row.messDeduction),
      messDeductionBr: String(row.messDeductionBr),
      otherDeduction: String(row.otherDeduction),
      paymentMode: row.paymentMode,
      paymentStatus: row.paymentStatus,
      amountPaid: String(row.amountPaid),
      remarks: row.remarks || "",
    });
    setEditOpen(true);
  };

  const handleSaveRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRow) return;
    setSaving(true);
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeRow.id,
          holidayPay: Number(editForm.holidayPay) || 0,
          attendanceIncentive: Number(editForm.attendanceIncentive) || 0,
          prodAllowance: Number(editForm.prodAllowance) || 0,
          extraIncentive: Number(editForm.extraIncentive) || 0,
          arrear: Number(editForm.arrear) || 0,
          pfEmployee: Number(editForm.pfEmployee) || 0,
          esiEmployee: Number(editForm.esiEmployee) || 0,
          advanceDeduction: Number(editForm.advanceDeduction) || 0,
          messDeduction: Number(editForm.messDeduction) || 0,
          messDeductionBr: Number(editForm.messDeductionBr) || 0,
          otherDeduction: Number(editForm.otherDeduction) || 0,
          paymentMode: editForm.paymentMode,
          paymentStatus: editForm.paymentStatus,
          amountPaid: Number(editForm.amountPaid) || 0,
          remarks: editForm.remarks.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Save failed");
      }
      toast.success(`Updated payroll for ${activeRow.employeeName}`);
      setEditOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update payroll row");
    } finally {
      setSaving(false);
    }
  };

  const toggleLock = async (row: PayrollRow) => {
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, isLocked: !row.isLocked }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) throw new Error(json?.error?.message || "Lock toggle failed");
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed");
    }
  };

  const buildExportOpts = () => ({
    title: `Monthly Payroll Register — ${month} (${category})`,
    subtitle: `Employees: ${kpis.headcount} | Net Payable: Rs ${kpis.totalNetPayable.toLocaleString("en-IN")} | Bank: Rs ${kpis.bankNet.toLocaleString("en-IN")} | Cash: Rs ${kpis.cashNet.toLocaleString("en-IN")}`,
    fileName: `FLEXICOM_HR_PAYROLL_${month}_${category}`,
    headers: [
      "ID No",
      "Name",
      "Designation",
      "Base Salary",
      "Present Days",
      "Gross Payable",
      "OT Hrs",
      "OT Salary",
      "PF",
      "ESI",
      "Advance",
      "Mess",
      "Net Payable",
      "Mode",
      "Bank / IFSC / A/c",
      "Status",
    ],
    rows: records.map((r) => [
      r.employeeCode,
      r.employeeName,
      r.designation || r.department,
      r.payType === "DAILY" ? `${r.baseSalary}/DAY` : r.baseSalary,
      r.presentDays,
      r.grossPayable,
      r.otHours,
      r.otSalary,
      r.pfEmployee,
      r.esiEmployee,
      r.advanceDeduction,
      r.messDeduction + r.messDeductionBr,
      r.netPayable,
      r.paymentMode,
      r.bankAccountNo ? `${r.bankName || ""} ${r.ifscCode || ""} ${r.bankAccountNo}`.trim() : "—",
      r.paymentStatus,
    ]),
    kpis: [
      { label: "Headcount", value: kpis.headcount },
      { label: "Gross Earned", value: `Rs ${kpis.totalGrossPayable.toLocaleString("en-IN")}` },
      { label: "OT Salary", value: `Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}` },
      { label: "Deductions", value: `Rs ${kpis.totalDeductions.toLocaleString("en-IN")}` },
      { label: "Net Payable", value: `Rs ${kpis.totalNetPayable.toLocaleString("en-IN")}` },
      { label: "Bank / Cash", value: `Rs ${kpis.bankNet.toLocaleString("en-IN")} / ${kpis.cashNet.toLocaleString("en-IN")}` },
    ],
    orientation: "landscape" as const,
  });

  const handlePrintOrPdf = async (mode: "print" | "pdf") => {
    const opts = buildExportOpts();
    const html = generateHrReportHtml(opts);
    await printOrSaveHrHtml(mode, html, opts.title, opts.fileName);
  };

  return (
    <div
      className={
        expanded
          ? "fixed top-[var(--titlebar-height,0px)] inset-x-0 bottom-0 z-50 bg-slate-50 flex flex-col p-4 gap-3 overflow-hidden"
          : "space-y-3"
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5">
          <Banknote className="h-5 w-5 text-slate-700" />
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900">
            Monthly Payroll
          </h1>
          <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
            {kpis.headcount} staff
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            variant={expanded ? "default" : "outline"}
            size="sm"
            onClick={() => setExpanded((v) => !v)}
            className={`h-8 text-xs ${expanded ? "bg-slate-900 text-white hover:bg-slate-800" : ""}`}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5 mr-1.5" /> : <Maximize2 className="h-3.5 w-3.5 mr-1.5" />}
            {expanded ? "Exit Fullscreen (Esc)" : "Expand"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportHrExcel(buildExportOpts())} className="h-8 text-xs">
            <Download className="h-3.5 w-3.5 mr-1" /> Excel
          </Button>
          <Button variant="outline" size="sm" onClick={() => handlePrintOrPdf("pdf")} className="h-8 text-xs">
            <FileDown className="h-3.5 w-3.5 mr-1" /> PDF
          </Button>
          <Button variant="outline" size="sm" onClick={() => handlePrintOrPdf("print")} className="h-8 text-xs">
            <Printer className="h-3.5 w-3.5 mr-1" /> Print
          </Button>
          {canCreate && (
            <Button size="sm" onClick={handleComputeMonth} disabled={computing} className="h-8 text-xs bg-slate-900 text-white hover:bg-slate-800">
              <Calculator className={`h-3.5 w-3.5 mr-1 ${computing ? "animate-spin" : ""}`} />
              {computing ? "Computing..." : "Compute / Sync Month"}
            </Button>
          )}
        </div>
      </div>

      {/* KPIs */}
      {!expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 shrink-0">
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs"><p className="text-[11px] font-medium text-slate-500">Employees</p><p className="text-lg font-semibold tabular-nums">{kpis.headcount}</p></Card>
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs"><p className="text-[11px] font-medium text-slate-500">Gross Payable</p><p className="text-lg font-semibold tabular-nums">Rs {kpis.totalGrossPayable.toLocaleString("en-IN")}</p></Card>
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs"><p className="text-[11px] font-medium text-slate-500">OT Salary</p><p className="text-lg font-semibold text-sky-700 tabular-nums">Rs {kpis.totalOtSalary.toLocaleString("en-IN")}</p></Card>
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs"><p className="text-[11px] font-medium text-slate-500">Deductions</p><p className="text-lg font-semibold text-rose-700 tabular-nums">Rs {kpis.totalDeductions.toLocaleString("en-IN")}</p></Card>
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs"><p className="text-[11px] font-medium text-slate-500">Net Payable</p><p className="text-lg font-semibold text-emerald-700 tabular-nums">Rs {kpis.totalNetPayable.toLocaleString("en-IN")}</p></Card>
          <Card className="p-3 border-slate-200/80 bg-white shadow-2xs">
            <p className="text-[11px] font-medium text-slate-500">Bank / Cash</p>
            <p className="text-xs font-mono font-semibold tabular-nums">B: Rs {kpis.bankNet.toLocaleString("en-IN")}</p>
            <p className="text-xs font-mono text-slate-500 tabular-nums">C: Rs {kpis.cashNet.toLocaleString("en-IN")}</p>
          </Card>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setCategory(c.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                category === c.key
                  ? "bg-slate-900 text-white"
                  : "bg-white border border-slate-200/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 w-44 text-xs bg-white" />
          <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="h-8 px-2 border border-slate-200 rounded-md text-xs bg-white">
            <option value="ALL">All Payout Modes</option>
            <option value="BANK">Bank Only</option>
            <option value="CASH">Cash Only</option>
            <option value="CHEQUE">Cheque Only</option>
          </select>
          <div className="relative w-44">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ID / name" className="pl-8 h-8 text-xs bg-white" />
          </div>
          <Button variant="outline" size="icon" onClick={loadData} className="h-8 w-8 bg-white">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Payroll Table */}
      <Card className={`${expanded ? "flex-1 min-h-0" : "max-h-[64vh]"} border-slate-200/80 bg-white rounded-xl overflow-hidden flex flex-col shadow-2xs`}>
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading payroll sheet...</div>
        ) : records.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No payroll generated for {month} yet. Click &ldquo;Compute / Sync Month&rdquo; to generate.
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 border-b border-slate-200 font-semibold">Employee</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Rate / Base</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Days (Hrs)</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Gross Payable</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">OT</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">PF / ESI</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Adv / Mess</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Net Payable</th>
                  <th className="px-3 py-2.5 border-b border-slate-200 font-semibold">Mode / Status</th>
                  {canUpdate && <th className="px-3 py-2.5 border-b border-slate-200 text-right font-semibold">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2">
                      <div className="font-semibold">{r.employeeName} <span className="font-mono text-[11px] text-muted-foreground">({r.employeeCode})</span></div>
                      <div className="text-[11px] text-muted-foreground">{r.designation} • {r.department}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div>Rs {r.baseSalary.toLocaleString("en-IN")}{r.payType === "DAILY" ? "/D" : "/M"}</div>
                      <div className="text-[10px] text-muted-foreground">Day: {r.pDayRate.toFixed(0)}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div className="font-semibold">{r.presentDays.toFixed(2)}d</div>
                      <div className="text-[10px] text-muted-foreground">{r.totalWorkHours.toFixed(1)}h (M:{r.markedDaysCount})</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                      Rs {r.grossPayable.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div>Rs {r.otSalary.toLocaleString("en-IN")}</div>
                      <div className="text-[10px] text-muted-foreground">{r.otHours}h</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums">
                      <div>PF: {r.pfEmployee}</div>
                      <div>ESI: {r.esiEmployee}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums">
                      <div>Adv: {r.advanceDeduction}</div>
                      <div>Mess: {r.messDeduction + r.messDeductionBr}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                      Rs {r.netPayable.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2">
                      <div className="text-[11px] font-semibold">{r.paymentMode}</div>
                      <Badge variant="outline" className="text-[10px]">{r.paymentStatus}</Badge>
                    </td>
                    {canUpdate && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button variant="ghost" size="icon" onClick={() => toggleLock(r)} title={r.isLocked ? "Unlock row" : "Lock row"} className="h-7 w-7">
                            {r.isLocked ? <Lock className="h-3.5 w-3.5 text-amber-600" /> : <Unlock className="h-3.5 w-3.5 text-muted-foreground" />}
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => openEditor(r)} disabled={r.isLocked} title="Edit allowances & deductions" className="h-7 w-7">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Edit Allowances / Deductions Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-3xl w-[95vw] max-h-[90vh] overflow-y-auto p-6">
          <DialogHeader className="pb-2 border-b border-border/60">
            <DialogTitle className="text-base font-bold">
              Payroll Adjustment — {activeRow?.employeeName} ({activeRow?.employeeCode})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Present: {activeRow?.presentDays.toFixed(2)}d • Base Earned: Rs {activeRow ? Math.round(activeRow.totalWorkHours * activeRow.pHrsRate).toLocaleString("en-IN") : 0} • OT: Rs {activeRow?.otSalary.toLocaleString("en-IN")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveRow} className="space-y-5 text-xs pt-2">
            <div className="space-y-3">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Allowances &amp; Additions
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div><label className="block font-medium mb-1.5">Holiday Pay</label><Input type="number" value={editForm.holidayPay} onChange={(e) => setEditForm({ ...editForm, holidayPay: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Attd Incentive</label><Input type="number" value={editForm.attendanceIncentive} onChange={(e) => setEditForm({ ...editForm, attendanceIncentive: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Prod Allowance</label><Input type="number" value={editForm.prodAllowance} onChange={(e) => setEditForm({ ...editForm, prodAllowance: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Extra Incentive</label><Input type="number" value={editForm.extraIncentive} onChange={(e) => setEditForm({ ...editForm, extraIncentive: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Arrear</label><Input type="number" value={editForm.arrear} onChange={(e) => setEditForm({ ...editForm, arrear: e.target.value })} className="h-9 text-xs font-mono" /></div>
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-border/60">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Statutory &amp; Deductions
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div><label className="block font-medium mb-1.5">PF @12%</label><Input type="number" value={editForm.pfEmployee} onChange={(e) => setEditForm({ ...editForm, pfEmployee: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">ESI @0.75%</label><Input type="number" value={editForm.esiEmployee} onChange={(e) => setEditForm({ ...editForm, esiEmployee: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Advance Recovery</label><Input type="number" value={editForm.advanceDeduction} onChange={(e) => setEditForm({ ...editForm, advanceDeduction: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Mess Deduction</label><Input type="number" value={editForm.messDeduction} onChange={(e) => setEditForm({ ...editForm, messDeduction: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Mess Ded. BR</label><Input type="number" value={editForm.messDeductionBr} onChange={(e) => setEditForm({ ...editForm, messDeductionBr: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Other Deduction</label><Input type="number" value={editForm.otherDeduction} onChange={(e) => setEditForm({ ...editForm, otherDeduction: e.target.value })} className="h-9 text-xs font-mono" /></div>
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-border/60">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Disbursement &amp; Payment Status
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-medium mb-1.5">Payment Mode</label>
                  <select value={editForm.paymentMode} onChange={(e) => setEditForm({ ...editForm, paymentMode: e.target.value })} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                    <option value="BANK">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1.5">Payment Status</label>
                  <select value={editForm.paymentStatus} onChange={(e) => setEditForm({ ...editForm, paymentStatus: e.target.value })} className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs">
                    <option value="PENDING">Pending</option>
                    <option value="BOOKED">Booked</option>
                    <option value="PAID">Paid</option>
                  </select>
                </div>
                <div><label className="block font-medium mb-1.5">Amount Paid (Rs)</label><Input type="number" value={editForm.amountPaid} onChange={(e) => setEditForm({ ...editForm, amountPaid: e.target.value })} className="h-9 text-xs font-mono" /></div>
                <div><label className="block font-medium mb-1.5">Remarks</label><Input value={editForm.remarks} onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })} placeholder="Optional note" className="h-9 text-xs" /></div>
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-border/60 gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} className="h-9 px-4">Cancel</Button>
              <Button type="submit" disabled={saving} className="h-9 px-5 bg-slate-900 text-white hover:bg-slate-800">
                {saving ? "Saving..." : "Recalculate & Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
