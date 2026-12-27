"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Users,
  Plus,
  Search,
  Pencil,
  Download,
  Printer,
  FileDown,
  RefreshCw,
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
import { HrSubNav } from "./HrSubNav";
import {
  exportHrExcel,
  generateHrReportHtml,
  printOrSaveHrHtml,
} from "@/lib/hr/hr-export-print";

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
  { key: "ALL", label: "All Active & Leave" },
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

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: "bg-emerald-500/10 text-emerald-700 border-emerald-500/20",
  ON_LEAVE: "bg-amber-500/10 text-amber-700 border-amber-500/20",
  LEFT: "bg-rose-500/10 text-rose-700 border-rose-500/20",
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

  const [modalOpen, setModalOpen] = useState(false);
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
    if (category === "ALL") return employees.filter((e) => e.status !== "LEFT");
    return employees.filter((e) => e.status !== "LEFT");
  }, [employees, category]);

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
    <div className="space-y-4">
      <HrSubNav />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Users className="h-5 w-5 text-slate-700" />
            Employee Master &amp; Wage Structure
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Monthly salaried staff (/26), daily-rated operators &amp; helpers, statutory EPF/ESI &amp; bank payout profiles.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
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
            <Button size="sm" onClick={() => openModal()} className="h-8 text-xs bg-slate-900 text-white hover:bg-slate-800">
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Employee
            </Button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Total Staff</p><p className="text-lg font-bold tabular-nums">{stats.total}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Active</p><p className="text-lg font-bold text-emerald-700 tabular-nums">{stats.active}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">On Leave</p><p className="text-lg font-bold text-amber-700 tabular-nums">{stats.onLeave}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Left EMP</p><p className="text-lg font-bold text-rose-700 tabular-nums">{stats.left}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Monthly (/26)</p><p className="text-lg font-bold tabular-nums">{stats.monthlyCount}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Daily Rated</p><p className="text-lg font-bold tabular-nums">{stats.dailyCount}</p></Card>
      </div>

      {/* Category Filter Pills + Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setCategory(t.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                category === t.key
                  ? "bg-slate-900 text-white"
                  : "bg-muted/60 text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, name, bank..."
              className="pl-8 h-8 text-xs"
            />
          </div>
          <Button variant="outline" size="icon" onClick={loadEmployees} className="h-8 w-8">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Directory Table + Mobile Cards */}
      <Card className="border-border/60 overflow-hidden">
        <div className="px-4 py-2 border-b border-border/60 flex items-center justify-between text-xs">
          <span className="font-semibold">Showing {visibleRows.length} employees</span>
          <span className="text-muted-foreground">Tap a row to edit salary, bank or status</span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-muted-foreground">Loading employee master...</div>
        ) : visibleRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-muted-foreground">No employees found.</div>
        ) : (
          <>
            <div className="divide-y divide-border/50 md:hidden">
              {visibleRows.map((e) => (
                <div
                  key={e.id}
                  onClick={canUpdate ? () => openModal(e) : undefined}
                  className="p-3.5 space-y-1 active:bg-muted/40"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-mono text-xs font-bold">{e.employeeCode}</span>{" "}
                      <span className="text-sm font-semibold">{e.name}</span>
                    </div>
                    <Badge variant="outline" className={`text-[10px] ${STATUS_BADGE[e.status] || ""}`}>
                      {e.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {e.designation} • {e.department} ({e.shiftHours}h)
                  </p>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="font-mono font-semibold">
                      Rs {e.baseSalary.toLocaleString("en-IN")} {e.payType === "DAILY" ? "/ Day" : "/ Mo"}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {e.defaultPaymentMode} {e.bankAccountNo ? `• ${e.bankAccountNo.slice(-4)}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground border-b border-border/60">
                  <tr>
                    <th className="px-3 py-2.5">ID No</th>
                    <th className="px-3 py-2.5">Employee</th>
                    <th className="px-3 py-2.5">Dept / Shift</th>
                    <th className="px-3 py-2.5">Wage Structure</th>
                    <th className="px-3 py-2.5">EPF / ESI</th>
                    <th className="px-3 py-2.5">Bank / Payout</th>
                    <th className="px-3 py-2.5">Status</th>
                    {canUpdate && <th className="px-3 py-2.5 text-right w-14">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {visibleRows.map((e) => (
                    <tr key={e.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2 font-mono font-semibold">{e.employeeCode}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-foreground">{e.name}</div>
                        <div className="text-[11px] text-muted-foreground">{e.designation}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div>{e.department}</div>
                        <div className="text-[11px] text-muted-foreground">{e.shiftHours}h shift • {e.companyOrContractor}</div>
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums">
                        <div className="font-semibold">
                          Rs {e.baseSalary.toLocaleString("en-IN")}
                          <span className="text-[10px] text-muted-foreground ml-1">
                            {e.payType === "DAILY" ? "/DAY" : "/MO"}
                          </span>
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          Day Rate: Rs {(e.payType === "DAILY" ? e.baseSalary : e.baseSalary / 26).toFixed(0)}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <div>EPF: {e.epfApplicable ? e.epfNumber || "Yes" : "—"}</div>
                        <div>ESI: {e.esiApplicable ? e.esiNumber || "Yes" : "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <div className="font-medium">{e.defaultPaymentMode} {e.bankName ? `• ${e.bankName}` : ""}</div>
                        {e.bankAccountNo && (
                          <div className="font-mono text-muted-foreground">
                            {e.bankAccountNo} {e.ifscCode ? `(${e.ifscCode})` : ""}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant="outline" className={`text-[10px] ${STATUS_BADGE[e.status] || ""}`}>
                          {e.status}
                        </Badge>
                      </td>
                      {canUpdate && (
                        <td className="px-3 py-2 text-right">
                          <Button variant="ghost" size="icon" onClick={() => openModal(e)} className="h-7 w-7">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* Add / Edit Employee Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">{editingId ? "Edit Employee Profile" : "Add New Employee"}</DialogTitle>
            <DialogDescription className="text-xs">
              Configure wage type (Monthly /26 vs Daily Rate), shift hours, statutory EPF/ESI and bank account.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium mb-1">ID No *</label>
                <Input
                  value={form.employeeCode}
                  onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                  placeholder="S-8188"
                  required
                  disabled={Boolean(editingId)}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="col-span-1 sm:col-span-2">
                <label className="block font-medium mb-1">Full Name *</label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium mb-1">Designation *</label>
                <Input
                  value={form.designation}
                  onChange={(e) => setForm({ ...form, designation: e.target.value })}
                  required
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Category *</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full h-8 px-2 border border-border rounded-md bg-background"
                >
                  {CATEGORY_TABS.filter((t) => t.key !== "ALL" && t.key !== "LEFT_EMP").map((t) => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Department</label>
                <Input
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full h-8 px-2 border border-border rounded-md bg-background"
                >
                  <option value="ACTIVE">Active</option>
                  <option value="ON_LEAVE">On Leave</option>
                  <option value="LEFT">Left EMP</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Pay Type</label>
                <select
                  value={form.payType}
                  onChange={(e) => setForm({ ...form, payType: e.target.value })}
                  className="w-full h-8 px-2 border border-border rounded-md bg-background"
                >
                  <option value="MONTHLY">Monthly (/26)</option>
                  <option value="DAILY">Daily Rate</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">
                  {form.payType === "DAILY" ? "Per Day Rate (Rs)" : "Monthly Salary (Rs)"}
                </label>
                <Input
                  type="number"
                  step="0.01"
                  value={form.baseSalary}
                  onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">DOJ</label>
                <Input
                  type="date"
                  value={form.doj}
                  onChange={(e) => setForm({ ...form, doj: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 border-t border-border/50">
              <div className="flex items-center gap-2 pt-4">
                <input
                  id="epfApp"
                  type="checkbox"
                  checked={form.epfApplicable}
                  onChange={(e) => setForm({ ...form, epfApplicable: e.target.checked })}
                />
                <label htmlFor="epfApp" className="font-medium">EPF @12%</label>
              </div>
              <div>
                <label className="block font-medium mb-1">EPF / UAN No</label>
                <Input
                  value={form.epfNumber}
                  onChange={(e) => setForm({ ...form, epfNumber: e.target.value })}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="flex items-center gap-2 pt-4">
                <input
                  id="esiApp"
                  type="checkbox"
                  checked={form.esiApplicable}
                  onChange={(e) => setForm({ ...form, esiApplicable: e.target.checked })}
                />
                <label htmlFor="esiApp" className="font-medium">ESI @0.75%</label>
              </div>
              <div>
                <label className="block font-medium mb-1">ESI IP No</label>
                <Input
                  value={form.esiNumber}
                  onChange={(e) => setForm({ ...form, esiNumber: e.target.value })}
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 border-t border-border/50">
              <div>
                <label className="block font-medium mb-1">Payment Mode</label>
                <select
                  value={form.defaultPaymentMode}
                  onChange={(e) => setForm({ ...form, defaultPaymentMode: e.target.value })}
                  className="w-full h-8 px-2 border border-border rounded-md bg-background"
                >
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Bank Name</label>
                <Input
                  value={form.bankName}
                  onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">IFSC Code</label>
                <Input
                  value={form.ifscCode}
                  onChange={(e) => setForm({ ...form, ifscCode: e.target.value })}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Bank Account No</label>
                <Input
                  value={form.bankAccountNo}
                  onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })}
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "Saving..." : "Save Employee"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
