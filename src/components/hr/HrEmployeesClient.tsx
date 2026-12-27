"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Users,
  Plus,
  Pencil,
  Download,
  Printer,
  FileDown,
  RefreshCw,
  Maximize2,
  Minimize2,
  UserCheck,
  Clock,
  UserMinus,
  CalendarClock,
  IndianRupee,
  Building2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  exportHrExcel,
  generateHrReportHtml,
  printOrSaveHrHtml,
} from "@/lib/hr/hr-export-print";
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

interface EmployeeRow {
  id: string;
  employeeCode: string;
  name: string;
  designation: string;
  category: string;
  department: string;
  companyOrContractor: string;
  doj?: string | null;
  rejoiningDate?: string | null;
  leftDate?: string | null;
  status: "ACTIVE" | "ON_LEAVE" | "LEFT";
  payType: "MONTHLY" | "DAILY";
  baseSalary: number;
  shiftHours: number;
  epfNumber?: string | null;
  epfApplicable: boolean;
  esiNumber?: string | null;
  esiApplicable: boolean;
  defaultPaymentMode: "BANK" | "CASH" | "CHEQUE";
  bankName?: string | null;
  bankBranch?: string | null;
  ifscCode?: string | null;
  bankAccountNo?: string | null;
  notes?: string | null;
}

const CATEGORY_TABS = [
  { key: "ALL", label: "All Active" },
  { key: "FLOOR_STAFF", label: "Floor Staff" },
  { key: "WINDER_MAN", label: "Winder Man" },
  { key: "TRAINEE_WINDER_MAN", label: "Trainee W/M" },
  { key: "LOOM_OPERATOR", label: "Loom Opt" },
  { key: "TRAINEE_LOOM_OPERATOR", label: "Trainee Loom" },
  { key: "MALE_HELPER", label: "Male Helper" },
  { key: "FEMALE_HELPER", label: "Female Helper" },
  { key: "OTHER", label: "Other" },
  { key: "LEFT_EMP", label: "Left EMP" },
];

const STATUS_META: Record<string, { label: string; tone: HrAccentTone }> = {
  ACTIVE: { label: "Active", tone: "emerald" },
  ON_LEAVE: { label: "On Leave", tone: "amber" },
  LEFT: { label: "Left", tone: "rose" },
};

export function HrEmployeesClient() {
  const { canCreate, canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [stats, setStats] = useState({
    total: 0,
    active: 0,
    onLeave: 0,
    left: 0,
    monthlyCount: 0,
    dailyCount: 0,
  });
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !modalOpen) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, modalOpen]);

  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    employeeCode: "",
    name: "",
    designation: "",
    category: "FLOOR_STAFF",
    department: "Floor Staff",
    companyOrContractor: "Flexicom",
    doj: "",
    status: "ACTIVE",
    payType: "MONTHLY",
    baseSalary: "20000",
    shiftHours: "12",
    epfNumber: "",
    epfApplicable: false,
    esiNumber: "",
    esiApplicable: false,
    defaultPaymentMode: "BANK",
    bankName: "",
    bankBranch: "",
    ifscCode: "",
    bankAccountNo: "",
    notes: "",
  });

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/hr/employees", window.location.origin);
      if (category !== "ALL") url.searchParams.set("category", category);
      if (category !== "LEFT_EMP") url.searchParams.set("status", "ALL");
      if (search.trim()) url.searchParams.set("search", search.trim());
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json.data ?? json;
        setEmployees(d.employees || []);
        if (d.stats) setStats(d.stats);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load employees");
    } finally {
      setLoading(false);
    }
  }, [category, search]);

  useEffect(() => {
    loadEmployees();
  }, [loadEmployees]);

  const visibleRows = useMemo(() => {
    if (category === "LEFT_EMP") return employees;
    return employees.filter((e) => e.status !== "LEFT");
  }, [employees, category]);

  const computedPreview = useMemo(() => {
    const sal = Number(form.baseSalary) || 0;
    const hrs = Number(form.shiftHours) || 12;
    const dayRate = form.payType === "DAILY" ? sal : sal / 26;
    const hrRate = hrs > 0 ? dayRate / hrs : 0;
    return { dayRate, hrRate };
  }, [form.baseSalary, form.payType, form.shiftHours]);

  const openModal = (emp?: EmployeeRow) => {
    if (emp) {
      setEditingId(emp.id);
      setForm({
        employeeCode: emp.employeeCode,
        name: emp.name,
        designation: emp.designation,
        category: emp.category,
        department: emp.department,
        companyOrContractor: emp.companyOrContractor || "Flexicom",
        doj: emp.doj ? emp.doj.slice(0, 10) : "",
        status: emp.status,
        payType: emp.payType,
        baseSalary: String(emp.baseSalary),
        shiftHours: String(emp.shiftHours || 12),
        epfNumber: emp.epfNumber || "",
        epfApplicable: emp.epfApplicable,
        esiNumber: emp.esiNumber || "",
        esiApplicable: emp.esiApplicable,
        defaultPaymentMode: emp.defaultPaymentMode,
        bankName: emp.bankName || "",
        bankBranch: emp.bankBranch || "",
        ifscCode: emp.ifscCode || "",
        bankAccountNo: emp.bankAccountNo || "",
        notes: emp.notes || "",
      });
    } else {
      setEditingId(null);
      setForm({
        employeeCode: "",
        name: "",
        designation: "",
        category: category !== "ALL" && category !== "LEFT_EMP" ? category : "FLOOR_STAFF",
        department: "Floor Staff",
        companyOrContractor: "Flexicom",
        doj: new Date().toISOString().slice(0, 10),
        status: "ACTIVE",
        payType: "MONTHLY",
        baseSalary: "18000",
        shiftHours: "12",
        epfNumber: "",
        epfApplicable: false,
        esiNumber: "",
        esiApplicable: false,
        defaultPaymentMode: "BANK",
        bankName: "",
        bankBranch: "",
        ifscCode: "",
        bankAccountNo: "",
        notes: "",
      });
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        employeeCode: form.employeeCode.trim(),
        name: form.name.trim(),
        designation: form.designation.trim(),
        category: form.category,
        department: form.department.trim(),
        companyOrContractor: form.companyOrContractor.trim() || "Flexicom",
        doj: form.doj || null,
        status: form.status,
        payType: form.payType,
        baseSalary: Number(form.baseSalary) || 0,
        shiftHours: Number(form.shiftHours) || 12,
        epfNumber: form.epfNumber.trim() || null,
        epfApplicable: form.epfApplicable,
        esiNumber: form.esiNumber.trim() || null,
        esiApplicable: form.esiApplicable,
        defaultPaymentMode: form.defaultPaymentMode,
        bankName: form.bankName.trim() || null,
        bankBranch: form.bankBranch.trim() || null,
        ifscCode: form.ifscCode.trim().toUpperCase() || null,
        bankAccountNo: form.bankAccountNo.trim() || null,
        notes: form.notes.trim() || null,
      };
      const res = await fetch("/api/hr/employees", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to save employee");
      }
      toast.success(json?.data?.message || "Employee saved");
      setModalOpen(false);
      await loadEmployees();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const buildExportOpts = () => ({
    title: `Employee Master — ${CATEGORY_TABS.find((t) => t.key === category)?.label || "All"}`,
    subtitle: `Active: ${stats.active} | Leave: ${stats.onLeave} | Left: ${stats.left}`,
    fileName: `FLEXICOM_HR_EMPLOYEES_${category}`,
    headers: [
      "ID No",
      "Name",
      "Designation",
      "Department",
      "DOJ",
      "Status",
      "Pay Type",
      "Salary / Rate",
      "Mode",
      "Bank Name",
      "IFSC",
      "Account No",
    ],
    rows: visibleRows.map((r) => [
      r.employeeCode,
      r.name,
      r.designation,
      r.department,
      r.doj ? r.doj.slice(0, 10) : "—",
      r.status,
      r.payType,
      r.payType === "DAILY" ? `${r.baseSalary}/DAY` : r.baseSalary,
      r.defaultPaymentMode,
      r.bankName || "—",
      r.ifscCode || "—",
      r.bankAccountNo || "—",
    ]),
    kpis: [
      { label: "Total Master", value: stats.total },
      { label: "Active", value: stats.active },
      { label: "On Leave", value: stats.onLeave },
      { label: "Left EMP", value: stats.left },
      { label: "Monthly (/26)", value: stats.monthlyCount },
      { label: "Daily Rated", value: stats.dailyCount },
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
        icon={Users}
        eyebrow="Workforce Registry"
        title="Employee Master"
        badge={<HrCountBadge>{visibleRows.length} shown</HrCountBadge>}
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
                onClick={() => openModal()}
                className="h-8 rounded-xl text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-xs"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Employee
              </Button>
            )}
          </>
        }
      />

      {!expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 shrink-0">
          <HrStatCard label="Total Master" value={stats.total} icon={Users} tone="slate" />
          <HrStatCard label="Active Roll" value={stats.active} icon={UserCheck} tone="emerald" />
          <HrStatCard label="On Leave" value={stats.onLeave} icon={Clock} tone="amber" />
          <HrStatCard label="Left EMP" value={stats.left} icon={UserMinus} tone="rose" />
          <HrStatCard label="Monthly (/26)" value={stats.monthlyCount} icon={CalendarClock} tone="sky" />
          <HrStatCard label="Daily Rated" value={stats.dailyCount} icon={IndianRupee} tone="indigo" />
        </div>
      )}

      {/* Sleek Filter & Search Command Bar */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3.5 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 shrink-0">
        <HrSegmentedTabs items={CATEGORY_TABS} value={category} onChange={setCategory} size="xs" />
        <div className="flex items-center gap-2 shrink-0">
          <HrSearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search ID, name, designation, bank..."
            className="w-full sm:w-64"
          />
          <Button
            variant="outline"
            size="icon"
            onClick={loadEmployees}
            title="Refresh directory"
            className="h-9 w-9 rounded-xl border-slate-200/80 bg-white hover:bg-slate-50 shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-slate-600 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Directory Table */}
      <div
        className={`${
          expanded ? "flex-1 min-h-0" : "max-h-[65vh]"
        } rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col`}
      >
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading employee master...</div>
        ) : visibleRows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No employees match your current filter.
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="divide-y divide-slate-100 md:hidden overflow-y-auto">
              {visibleRows.map((e) => {
                const sm = STATUS_META[e.status] || STATUS_META.ACTIVE;
                return (
                  <div
                    key={e.id}
                    onClick={canUpdate ? () => openModal(e) : undefined}
                    className="p-3.5 space-y-2 hover:bg-slate-50/70 active:bg-slate-100/70 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <HrEmployeeIdentity
                        code={e.employeeCode}
                        name={e.name}
                        subtitle={`${e.designation} • ${e.department} (${e.shiftHours}h)`}
                      />
                      <HrStatusPill label={sm.label} tone={sm.tone} />
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1 pl-10">
                      <span className="font-mono font-semibold text-slate-900">
                        Rs {e.baseSalary.toLocaleString("en-IN")}
                        <span className="text-[10px] font-normal text-slate-400 ml-1">
                          {e.payType === "DAILY" ? "/day" : "/mo"}
                        </span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {e.defaultPaymentMode}
                        {e.bankAccountNo ? ` • ••${e.bankAccountNo.slice(-4)}` : ""}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Sleek Table */}
            <div className="hidden md:block flex-1 overflow-auto">
              <table className="w-full text-left text-xs border-separate border-spacing-0">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                  <tr>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Employee</th>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Department &amp; Shift</th>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Wage Structure</th>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Statutory</th>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Disbursement</th>
                    <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Status</th>
                    {canUpdate && (
                      <th className="px-4 py-3 border-b border-slate-200/80 text-right w-14 font-semibold">
                        Edit
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRows.map((e) => {
                    const sm = STATUS_META[e.status] || STATUS_META.ACTIVE;
                    return (
                      <tr
                        key={e.id}
                        className="group hover:bg-sky-50/35 transition-colors duration-150"
                      >
                        <td className="px-4 py-2.5">
                          <HrEmployeeIdentity
                            code={e.employeeCode}
                            name={e.name}
                            subtitle={e.designation}
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-800">{e.department}</div>
                          <div className="text-[10.5px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <span>{e.shiftHours}h shift</span>
                            <span>•</span>
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="h-2.5 w-2.5" />
                              {e.companyOrContractor}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            Rs {e.baseSalary.toLocaleString("en-IN")}
                            <span className="text-[10px] font-medium text-slate-400 ml-1">
                              {e.payType === "DAILY" ? "/DAY" : "/MO"}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-slate-400 mt-0.5">
                            Day Eq: Rs {(e.payType === "DAILY" ? e.baseSalary : e.baseSalary / 26).toFixed(0)}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-[11px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {e.epfApplicable ? (
                              <span className="inline-flex items-center rounded-md bg-sky-50 border border-sky-200/70 px-1.5 py-0.5 text-[10px] font-mono text-sky-700">
                                EPF{e.epfNumber ? `: ${e.epfNumber}` : ""}
                              </span>
                            ) : (
                              <span className="text-slate-300 text-[10px]">No EPF</span>
                            )}
                            {e.esiApplicable ? (
                              <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200/70 px-1.5 py-0.5 text-[10px] font-mono text-indigo-700">
                                ESI{e.esiNumber ? `: ${e.esiNumber}` : ""}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-[11px]">
                          <div className="font-medium text-slate-700">
                            {e.defaultPaymentMode}
                            {e.bankName ? (
                              <span className="text-slate-400 font-normal"> • {e.bankName}</span>
                            ) : null}
                          </div>
                          {e.bankAccountNo && (
                            <div className="font-mono text-[10.5px] text-slate-400 mt-0.5">
                              {e.bankAccountNo} {e.ifscCode ? `(${e.ifscCode})` : ""}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <HrStatusPill label={sm.label} tone={sm.tone} />
                        </td>
                        {canUpdate && (
                          <td className="px-4 py-2.5 text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => openModal(e)}
                              className="h-7 w-7 rounded-lg text-slate-400 group-hover:text-slate-800 hover:bg-white hover:shadow-2xs"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Spacious Add / Edit Employee Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-3xl w-[95vw] max-h-[90vh] overflow-y-auto p-0 rounded-2xl border-slate-200/80 shadow-2xl">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2.5">
              <span>{editingId ? `Edit Employee — ${form.employeeCode}` : "Add New Employee"}</span>
              <span className="rounded-lg bg-sky-50 border border-sky-200/70 px-2 py-0.5 text-[11px] font-mono font-semibold text-sky-700">
                Day Rate Eq: Rs {Math.round(computedPreview.dayRate).toLocaleString("en-IN")} •{" "}
                Rs {computedPreview.hrRate.toFixed(1)}/hr
              </span>
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSave} className="p-6 space-y-5 text-xs">
            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3.5">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Identity &amp; Department
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">ID No *</label>
                  <Input
                    value={form.employeeCode}
                    onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                    placeholder="e.g. S-8188"
                    required
                    disabled={Boolean(editingId)}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1.5">Full Name *</label>
                  <Input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Employee full name"
                    required
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Designation *</label>
                  <Input
                    value={form.designation}
                    onChange={(e) => setForm({ ...form, designation: e.target.value })}
                    placeholder="e.g. Loom Operator"
                    required
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Category *</label>
                  <select
                    value={form.category}
                    onChange={(e) => {
                      const cat = e.target.value;
                      const defaults: Record<
                        string,
                        { payType: string; rate: string; shift: string; dept: string }
                      > = {
                        FLOOR_STAFF: { payType: "MONTHLY", rate: "20000", shift: "12", dept: "Floor Staff" },
                        WINDER_MAN: { payType: "DAILY", rate: "625", shift: "12", dept: "W/M" },
                        TRAINEE_WINDER_MAN: { payType: "DAILY", rate: "503", shift: "12", dept: "Tr./WM" },
                        LOOM_OPERATOR: { payType: "DAILY", rate: "620", shift: "12", dept: "Male/Loom Operater" },
                        TRAINEE_LOOM_OPERATOR: { payType: "DAILY", rate: "503", shift: "12", dept: "Male/Loom /Tr/opt" },
                        MALE_HELPER: { payType: "DAILY", rate: "503", shift: "12", dept: "Male/Helper" },
                        FEMALE_HELPER: { payType: "DAILY", rate: "503", shift: "10", dept: "Female / Helper" },
                        OTHER: { payType: "MONTHLY", rate: "18000", shift: "12", dept: "Other" },
                      };
                      const def = defaults[cat];
                      setForm({
                        ...form,
                        category: cat,
                        ...(!editingId && def
                          ? {
                              payType: def.payType,
                              baseSalary: def.rate,
                              shiftHours: def.shift,
                              department: def.dept,
                            }
                          : {}),
                      });
                    }}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    {CATEGORY_TABS.filter((t) => t.key !== "ALL" && t.key !== "LEFT_EMP").map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Department</label>
                  <Input
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3.5">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Employment Status &amp; Wages
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="ON_LEAVE">On Leave</option>
                    <option value="LEFT">Left EMP</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Pay Type</label>
                  <select
                    value={form.payType}
                    onChange={(e) => setForm({ ...form, payType: e.target.value })}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    <option value="MONTHLY">Monthly (/26)</option>
                    <option value="DAILY">Daily Rate</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    {form.payType === "DAILY" ? "Day Rate (Rs)" : "Monthly Salary (Rs)"}
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    value={form.baseSalary}
                    onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Date of Joining</label>
                  <Input
                    type="date"
                    value={form.doj}
                    onChange={(e) => setForm({ ...form, doj: e.target.value })}
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3.5">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Statutory Compliance
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex items-end gap-3 p-3 rounded-xl border border-slate-200/80 bg-white">
                  <label className="flex items-center gap-2 font-semibold text-slate-700 h-9 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.epfApplicable}
                      onChange={(e) => setForm({ ...form, epfApplicable: e.target.checked })}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    EPF (12%)
                  </label>
                  <div className="flex-1">
                    <label className="block text-[10.5px] text-slate-400 mb-1">EPF / UAN Number</label>
                    <Input
                      value={form.epfNumber}
                      onChange={(e) => setForm({ ...form, epfNumber: e.target.value })}
                      placeholder="Optional UAN"
                      className="h-9 rounded-xl text-xs font-mono bg-slate-50/60"
                    />
                  </div>
                </div>
                <div className="flex items-end gap-3 p-3 rounded-xl border border-slate-200/80 bg-white">
                  <label className="flex items-center gap-2 font-semibold text-slate-700 h-9 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.esiApplicable}
                      onChange={(e) => setForm({ ...form, esiApplicable: e.target.checked })}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    ESI (0.75%)
                  </label>
                  <div className="flex-1">
                    <label className="block text-[10.5px] text-slate-400 mb-1">ESI IP Number</label>
                    <Input
                      value={form.esiNumber}
                      onChange={(e) => setForm({ ...form, esiNumber: e.target.value })}
                      placeholder="Optional IP No"
                      className="h-9 rounded-xl text-xs font-mono bg-slate-50/60"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 space-y-3.5">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400">
                Bank &amp; Disbursement
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Payment Mode</label>
                  <select
                    value={form.defaultPaymentMode}
                    onChange={(e) => setForm({ ...form, defaultPaymentMode: e.target.value })}
                    className={`w-full ${hrSelectClassName}`}
                  >
                    <option value="BANK">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Bank Name</label>
                  <Input
                    value={form.bankName}
                    onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                    placeholder="e.g. SBI"
                    className="h-9 rounded-xl text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">IFSC Code</label>
                  <Input
                    value={form.ifscCode}
                    onChange={(e) => setForm({ ...form, ifscCode: e.target.value })}
                    placeholder="SBIN000..."
                    className="h-9 rounded-xl text-xs font-mono uppercase bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Account Number</label>
                  <Input
                    value={form.bankAccountNo}
                    onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })}
                    placeholder="Account No"
                    className="h-9 rounded-xl text-xs font-mono bg-white"
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-slate-100 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setModalOpen(false)}
                className="h-9 px-4 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {saving ? "Saving..." : "Save Employee"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </HrPageShell>
  );
}
