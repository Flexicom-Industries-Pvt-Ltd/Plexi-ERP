"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Banknote,
  Calculator,
  Download,
  FileDown,
  Lock,
  Pencil,
  Printer,
  RefreshCw,
  Unlock,
  Maximize2,
  Minimize2,
  Users,
  TrendingUp,
  Timer,
  MinusCircle,
  Wallet,
  Landmark,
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
import { exportHrExcel, generateHrReportHtml, printOrSaveHrHtml } from "@/lib/hr/hr-export-print";
import {
  HrCountBadge,
  HrEmployeeIdentity,
  HrPageHeader,
  HrPageShell,
  HrSearchInput,
  HrSegmentedTabs,
  HrStatCard,
  HrStatusPill,
  hrSelectClassName,
  type HrAccentTone,
} from "./HrUiPrimitives";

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

const PAYMENT_STATUS_META: Record<string, { label: string; tone: HrAccentTone }> = {
  PENDING: { label: "Pending", tone: "amber" },
  BOOKED: { label: "Booked", tone: "sky" },
  PAID: { label: "Paid", tone: "emerald" },
};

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

  const liveModalTotals = useMemo(() => {
    if (!activeRow) return { allowances: 0, deductions: 0, estNet: 0 };
    const allowances =
      (Number(editForm.holidayPay) || 0) +
      (Number(editForm.attendanceIncentive) || 0) +
      (Number(editForm.prodAllowance) || 0) +
      (Number(editForm.extraIncentive) || 0) +
      (Number(editForm.arrear) || 0);
    const deductions =
      (Number(editForm.pfEmployee) || 0) +
      (Number(editForm.esiEmployee) || 0) +
      (Number(editForm.advanceDeduction) || 0) +
      (Number(editForm.messDeduction) || 0) +
      (Number(editForm.messDeductionBr) || 0) +
      (Number(editForm.otherDeduction) || 0);
    const prevAllowances =
      activeRow.holidayPay +
      activeRow.attendanceIncentive +
      activeRow.prodAllowance +
      activeRow.extraIncentive +
      activeRow.arrear;
    const baseAndOt = activeRow.grossPayable - prevAllowances + activeRow.otSalary;
    return { allowances, deductions, estNet: Math.round(baseAndOt + allowances - deductions) };
  }, [activeRow, editForm]);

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
      {
        label: "Bank / Cash",
        value: `Rs ${kpis.bankNet.toLocaleString("en-IN")} / ${kpis.cashNet.toLocaleString("en-IN")}`,
      },
    ],
    orientation: "landscape" as const,
  });

  const handlePrintOrPdf = async (mode: "print" | "pdf") => {
    const opts = buildExportOpts();
    const html = generateHrReportHtml(opts);
    await printOrSaveHrHtml(mode, html, opts.title, opts.fileName);
  };

  return (
    <HrPageShell expanded={expanded}>
      <HrPageHeader
        icon={Banknote}
        eyebrow="Disbursement & Compliance"
        title={`Monthly Payroll (${month})`}
        badge={<HrCountBadge>{kpis.headcount} staff</HrCountBadge>}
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
              onClick={() => exportHrExcel(buildExportOpts())}
              className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
            >
              <Download className="h-3.5 w-3.5 mr-1.5 text-emerald-600" /> Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePrintOrPdf("pdf")}
              className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
            >
              <FileDown className="h-3.5 w-3.5 mr-1.5 text-sky-600" /> PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePrintOrPdf("print")}
              className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
            >
              <Printer className="h-3.5 w-3.5 mr-1.5 text-slate-500" /> Print
            </Button>
            {canCreate && (
              <Button
                size="sm"
                onClick={handleComputeMonth}
                disabled={computing}
                className="h-8 rounded-xl text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-xs"
              >
                <Calculator className={`h-3.5 w-3.5 mr-1.5 ${computing ? "animate-spin" : ""}`} />
                {computing ? "Computing..." : "Compute / Sync Month"}
              </Button>
            )}
          </>
        }
      />

      {!expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 shrink-0">
          <HrStatCard label="Employees" value={kpis.headcount} icon={Users} tone="slate" />
          <HrStatCard
            label="Gross Payable"
            value={`Rs ${kpis.totalGrossPayable.toLocaleString("en-IN")}`}
            icon={TrendingUp}
            tone="indigo"
          />
          <HrStatCard
            label="OT Salary"
            value={`Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}`}
            icon={Timer}
            tone="sky"
          />
          <HrStatCard
            label="Deductions"
            value={`Rs ${kpis.totalDeductions.toLocaleString("en-IN")}`}
            icon={MinusCircle}
            tone="rose"
          />
          <HrStatCard
            label="Net Payable"
            value={`Rs ${kpis.totalNetPayable.toLocaleString("en-IN")}`}
            icon={Wallet}
            tone="emerald"
          />
          <HrStatCard
            label="Bank Payout"
            value={`Rs ${kpis.bankNet.toLocaleString("en-IN")}`}
            hint={`Cash: Rs ${kpis.cashNet.toLocaleString("en-IN")}`}
            icon={Landmark}
            tone="amber"
          />
        </div>
      )}

      {/* Command Bar */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3.5 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 shrink-0">
        <HrSegmentedTabs items={CATEGORIES} value={category} onChange={setCategory} size="xs" />

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 w-40 rounded-xl text-xs bg-slate-50/70 border-slate-200/80 font-medium"
          />
          <select
            value={paymentMode}
            onChange={(e) => setPaymentMode(e.target.value)}
            className={hrSelectClassName}
          >
            <option value="ALL">All Payout Modes</option>
            <option value="BANK">Bank Only</option>
            <option value="CASH">Cash Only</option>
            <option value="CHEQUE">Cheque Only</option>
          </select>
          <HrSearchInput value={search} onChange={setSearch} className="w-48" />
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

      {/* Payroll Table */}
      <div
        className={`${
          expanded ? "flex-1 min-h-0" : "max-h-[64vh]"
        } rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col`}
      >
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading payroll sheet...</div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No payroll generated for {month} yet. Click &ldquo;Compute / Sync Month&rdquo; to generate.
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                <tr>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Employee</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">Rate / Base</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">Days (Hrs)</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">Gross Payable</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">OT Pay</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">PF / ESI</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">Adv / Mess</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 text-right font-semibold">Net Payable</th>
                  <th className="px-3 py-3 border-b border-slate-200/80 font-semibold">Payout Status</th>
                  {canUpdate && (
                    <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => {
                  const stMeta = PAYMENT_STATUS_META[r.paymentStatus] || PAYMENT_STATUS_META.PENDING;
                  return (
                    <tr key={r.id} className="group hover:bg-sky-50/35 transition-colors">
                      <td className="px-4 py-2.5">
                        <HrEmployeeIdentity
                          code={r.employeeCode}
                          name={r.employeeName}
                          subtitle={`${r.designation || "Staff"} • ${r.department}`}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900">
                          Rs {r.baseSalary.toLocaleString("en-IN")}
                          <span className="text-[10px] text-slate-400 ml-0.5">
                            {r.payType === "DAILY" ? "/D" : "/M"}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-slate-400">Day: Rs {r.pDayRate.toFixed(0)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">{r.presentDays.toFixed(2)}d</div>
                        <div className="text-[10.5px] text-slate-400">
                          {r.totalWorkHours.toFixed(1)}h (M:{r.markedDaysCount})
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-800 tabular-nums">
                        Rs {r.grossPayable.toLocaleString("en-IN")}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-sky-700">Rs {r.otSalary.toLocaleString("en-IN")}</div>
                        <div className="text-[10.5px] text-slate-400">{r.otHours}h</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-slate-600">
                        <div>PF: {r.pfEmployee}</div>
                        <div className="text-slate-400">ESI: {r.esiEmployee}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-slate-600">
                        <div>Adv: {r.advanceDeduction}</div>
                        <div className="text-slate-400">
                          Mess: {r.messDeduction + r.messDeductionBr}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        Rs {r.netPayable.toLocaleString("en-IN")}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10.5px] font-mono font-semibold text-slate-500">
                            {r.paymentMode}
                          </span>
                          <HrStatusPill label={stMeta.label} tone={stMeta.tone} />
                        </div>
                      </td>
                      {canUpdate && (
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => toggleLock(r)}
                              title={r.isLocked ? "Unlock row" : "Lock row"}
                              className="h-7 w-7 rounded-lg"
                            >
                              {r.isLocked ? (
                                <Lock className="h-3.5 w-3.5 text-amber-600" />
                              ) : (
                                <Unlock className="h-3.5 w-3.5 text-slate-400" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => openEditor(r)}
                              disabled={r.isLocked}
                              title="Edit allowances & deductions"
                              className="h-7 w-7 rounded-lg text-slate-500 hover:text-slate-900"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Spacious Payroll Adjustment Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-3xl w-[95vw] max-h-[90vh] overflow-y-auto p-0 rounded-2xl border-slate-200/80 shadow-2xl">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              Payroll Adjustment — {activeRow?.employeeName} ({activeRow?.employeeCode})
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Present: {activeRow?.presentDays.toFixed(2)}d • Base Earned: Rs{" "}
              {activeRow
                ? Math.round(activeRow.totalWorkHours * activeRow.pHrsRate).toLocaleString("en-IN")
                : 0}{" "}
              • OT: Rs {activeRow?.otSalary.toLocaleString("en-IN")}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveRow} className="p-6 space-y-5 text-xs">
            {/* Live Preview Ribbon */}
            <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50">
              <div>
                <span className="text-[10.5px] font-medium text-slate-500 block">
                  Added Allowances
                </span>
                <span className="font-mono font-bold text-sm text-sky-700">
                  + Rs {liveModalTotals.allowances.toLocaleString("en-IN")}
                </span>
              </div>
              <div>
                <span className="text-[10.5px] font-medium text-slate-500 block">
                  Total Deductions
                </span>
                <span className="font-mono font-bold text-sm text-rose-700">
                  − Rs {liveModalTotals.deductions.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10.5px] font-semibold text-emerald-800 block">
                  Est. Net Payable
                </span>
                <span className="font-mono font-bold text-base text-emerald-900">
                  Rs {liveModalTotals.estNet.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Allowances &amp; Additions
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Holiday Pay</label>
                  <Input
                    type="number"
                    value={editForm.holidayPay}
                    onChange={(e) => setEditForm({ ...editForm, holidayPay: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Attd Incentive</label>
                  <Input
                    type="number"
                    value={editForm.attendanceIncentive}
                    onChange={(e) =>
                      setEditForm({ ...editForm, attendanceIncentive: e.target.value })
                    }
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Prod Allowance</label>
                  <Input
                    type="number"
                    value={editForm.prodAllowance}
                    onChange={(e) => setEditForm({ ...editForm, prodAllowance: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Extra Incentive</label>
                  <Input
                    type="number"
                    value={editForm.extraIncentive}
                    onChange={(e) => setEditForm({ ...editForm, extraIncentive: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Arrear</label>
                  <Input
                    type="number"
                    value={editForm.arrear}
                    onChange={(e) => setEditForm({ ...editForm, arrear: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Statutory &amp; Deductions
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">PF @12%</label>
                  <Input
                    type="number"
                    value={editForm.pfEmployee}
                    onChange={(e) => setEditForm({ ...editForm, pfEmployee: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">ESI @0.75%</label>
                  <Input
                    type="number"
                    value={editForm.esiEmployee}
                    onChange={(e) => setEditForm({ ...editForm, esiEmployee: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Advance Recovery
                  </label>
                  <Input
                    type="number"
                    value={editForm.advanceDeduction}
                    onChange={(e) => setEditForm({ ...editForm, advanceDeduction: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Mess Deduction
                  </label>
                  <Input
                    type="number"
                    value={editForm.messDeduction}
                    onChange={(e) => setEditForm({ ...editForm, messDeduction: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Mess Ded. BR</label>
                  <Input
                    type="number"
                    value={editForm.messDeductionBr}
                    onChange={(e) => setEditForm({ ...editForm, messDeductionBr: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Other Deduction
                  </label>
                  <Input
                    type="number"
                    value={editForm.otherDeduction}
                    onChange={(e) => setEditForm({ ...editForm, otherDeduction: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Disbursement &amp; Payment Status
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Payment Mode</label>
                  <select
                    value={editForm.paymentMode}
                    onChange={(e) => setEditForm({ ...editForm, paymentMode: e.target.value })}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    <option value="BANK">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Payment Status
                  </label>
                  <select
                    value={editForm.paymentStatus}
                    onChange={(e) => setEditForm({ ...editForm, paymentStatus: e.target.value })}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    <option value="PENDING">Pending</option>
                    <option value="BOOKED">Booked</option>
                    <option value="PAID">Paid</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Amount Paid (Rs)
                  </label>
                  <Input
                    type="number"
                    value={editForm.amountPaid}
                    onChange={(e) => setEditForm({ ...editForm, amountPaid: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Remarks</label>
                  <Input
                    value={editForm.remarks}
                    onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                    placeholder="Optional note"
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-slate-100 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
                className="h-9 px-4 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {saving ? "Saving..." : "Recalculate & Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </HrPageShell>
  );
}
