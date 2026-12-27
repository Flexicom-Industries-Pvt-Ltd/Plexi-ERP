"use client";

import { useCallback, useEffect, useState } from "react";
import { Timer, Download, FileDown, Maximize2, Minimize2, Printer, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import { exportHrExcel, generateHrReportHtml, printOrSaveHrHtml } from "@/lib/hr/hr-export-print";

interface OtDayCell {
  regularOtHours: number;
  doubleShiftHours: number;
  totalOtHours: number;
  isDayPlusNight: boolean;
  approvalStatus: "PENDING" | "APPROVED" | "NOT_CONFIRMED";
  remarks: string | null;
}

interface OtRow {
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  category: string;
  payType: "MONTHLY" | "DAILY";
  baseSalary: number;
  pDayRate: number;
  pHrsRate: number;
  totalHours: number;
  doubleShiftDays: number;
  otSalary: number;
  days: Record<number, OtDayCell>;
}

const CATEGORIES = [
  { key: "ALL", label: "All Categories" },
  { key: "WINDER_MAN", label: "Winder Man" },
  { key: "LOOM_OPERATOR", label: "Loom Opt" },
  { key: "MALE_HELPER", label: "Male Helper" },
  { key: "FEMALE_HELPER", label: "Female Helper" },
  { key: "FLOOR_STAFF", label: "Floor Staff" },
  { key: "OTHER", label: "Other" },
];

export function HrOvertimeClient() {
  const { canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [month, setMonth] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7)
  );
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [daysInMonth, setDaysInMonth] = useState(31);
  const [rows, setRows] = useState<OtRow[]>([]);
  const [kpis, setKpis] = useState({ employeesWithOt: 0, totalOtHours: 0, totalOtSalary: 0 });
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editRow, setEditRow] = useState<OtRow | null>(null);
  const [editDay, setEditDay] = useState(1);
  const [regularHours, setRegularHours] = useState("0");
  const [isDayNight, setIsDayNight] = useState(false);
  const [approvalStatus, setApprovalStatus] = useState<"APPROVED" | "PENDING" | "NOT_CONFIRMED">("APPROVED");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/hr/overtime", window.location.origin);
      url.searchParams.set("month", month);
      url.searchParams.set("category", category);
      if (search.trim()) url.searchParams.set("search", search.trim());
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json.data ?? json;
        setDaysInMonth(d.daysInMonth || 31);
        setRows(d.rows || []);
        if (d.kpis) setKpis(d.kpis);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load Overtime register");
    } finally {
      setLoading(false);
    }
  }, [month, category, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCell = (row: OtRow, day: number) => {
    if (!canUpdate) return;
    const cell = row.days[day];
    setEditRow(row);
    setEditDay(day);
    setRegularHours(cell ? String(cell.regularOtHours) : "4");
    setIsDayNight(cell?.isDayPlusNight ?? false);
    setApprovalStatus(cell?.approvalStatus ?? "APPROVED");
    setRemarks(cell?.remarks || "");
    setEditOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    setSaving(true);
    try {
      const dateStr = `${month}-${String(editDay).padStart(2, "0")}`;
      const res = await fetch("/api/hr/overtime", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateStr,
          employeeCode: editRow.employeeCode,
          regularOtHours: Number(regularHours) || 0,
          isDayPlusNight: isDayNight,
          doubleShiftHours: isDayNight ? 12 : 0,
          approvalStatus,
          remarks: remarks.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to save OT");
      }
      toast.success(`Saved OT for ${editRow.name} (${dateStr})`);
      setEditOpen(false);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const dayNumbers = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const buildExportOpts = () => ({
    title: `Overtime Register — ${month}`,
    subtitle: `Employees w/ OT: ${kpis.employeesWithOt} | Total Hours: ${kpis.totalOtHours}h | Total OT Salary: Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}`,
    fileName: `FLEXICOM_HR_OVERTIME_${month}`,
    headers: [
      "ID No",
      "Name",
      "Designation",
      ...dayNumbers.map(String),
      "Total Hrs",
      "P Day Rate",
      "P Hrs Rate",
      "OT Salary",
    ],
    rows: rows.map((r) => [
      r.employeeCode,
      r.name,
      r.designation,
      ...dayNumbers.map((d) => {
        const c = r.days[d];
        if (!c) return "";
        return c.isDayPlusNight ? `${c.totalOtHours} (D+N)` : c.totalOtHours;
      }),
      r.totalHours,
      r.pDayRate,
      r.pHrsRate,
      r.otSalary,
    ]),
    kpis: [
      { label: "Staff w/ OT", value: kpis.employeesWithOt },
      { label: "Total OT Hours", value: `${kpis.totalOtHours}h` },
      { label: "Total OT Salary", value: `Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}` },
    ],
    orientation: "landscape" as const,
  });

  const handlePrintOrPdf = async (mode: "print" | "pdf") => {
    const opts = buildExportOpts();
    const html = generateHrReportHtml(opts);
    await printOrSaveHrHtml(mode, html, opts.title, opts.fileName);
  };

  return (
    <div className={expanded ? "fixed inset-0 z-50 bg-background p-4 overflow-auto space-y-3" : "space-y-4"}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Timer className="h-5 w-5 text-slate-700" />
            Overtime Register ({month})
          </h1>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => setExpanded((v) => !v)} className="h-8 text-xs">
            {expanded ? <Minimize2 className="h-3.5 w-3.5 mr-1" /> : <Maximize2 className="h-3.5 w-3.5 mr-1" />}
            {expanded ? "Exit Full" : "Expand"}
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
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Staff With OT</p><p className="text-lg font-bold tabular-nums">{kpis.employeesWithOt}</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Total Confirmed OT Hrs</p><p className="text-lg font-bold tabular-nums">{kpis.totalOtHours.toFixed(1)}h</p></Card>
        <Card className="p-3 border-border/60"><p className="text-[11px] text-muted-foreground">Total OT Salary</p><p className="text-lg font-bold text-emerald-700 tabular-nums">Rs {kpis.totalOtSalary.toLocaleString("en-IN")}</p></Card>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setCategory(c.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap ${
                category === c.key ? "bg-slate-900 text-white" : "bg-muted/60 text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 w-36 text-xs" />
          <div className="relative w-48">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ID / name" className="pl-8 h-8 text-xs" />
          </div>
          <Button variant="outline" size="icon" onClick={loadData} className="h-8 w-8">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      <Card className="border-border/60 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-muted-foreground">Loading Overtime Register...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead className="bg-muted/50 text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="sticky left-0 z-10 bg-muted/95 px-2.5 py-2 border-r border-border/50 min-w-[74px]">ID</th>
                  <th className="sticky left-[74px] z-10 bg-muted/95 px-2.5 py-2 border-r border-border/50 min-w-[145px]">Employee</th>
                  {dayNumbers.map((d) => (
                    <th key={d} className="px-1 py-2 text-center border-r border-border/40 min-w-[34px] tabular-nums">{d}</th>
                  ))}
                  <th className="px-2 py-2 text-right font-bold border-l border-border/60 bg-slate-50">Total Hrs</th>
                  <th className="px-2 py-2 text-right font-bold bg-slate-50">Hrs Rate</th>
                  <th className="px-2 py-2 text-right font-bold bg-slate-50">OT Salary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {rows.map((r) => (
                  <tr key={r.employeeCode} className="hover:bg-muted/20">
                    <td className="sticky left-0 z-10 bg-card px-2.5 py-1.5 font-mono font-semibold border-r border-border/50">{r.employeeCode}</td>
                    <td className="sticky left-[74px] z-10 bg-card px-2.5 py-1.5 border-r border-border/50">
                      <div className="font-semibold truncate max-w-[140px]">{r.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate max-w-[140px]">{r.designation}</div>
                    </td>
                    {dayNumbers.map((d) => {
                      const c = r.days[d];
                      const style = !c
                        ? "text-muted-foreground/30"
                        : c.approvalStatus === "NOT_CONFIRMED"
                        ? "bg-rose-100 text-rose-800 line-through"
                        : c.isDayPlusNight
                        ? "bg-amber-100 text-amber-900 font-bold"
                        : "bg-emerald-50 text-emerald-800 font-semibold";
                      return (
                        <td
                          key={d}
                          onClick={() => openCell(r, d)}
                          title={c ? `${c.totalOtHours}h${c.isDayPlusNight ? " (DAY+NIGHT)" : ""} • ${c.approvalStatus}` : "Click to enter OT"}
                          className={`px-0.5 py-1 text-center border-r border-border/40 font-mono tabular-nums ${
                            canUpdate ? "cursor-pointer hover:ring-1 hover:ring-slate-900" : ""
                          } ${style}`}
                        >
                          {c ? (c.isDayPlusNight ? `${c.totalOtHours}*` : c.totalOtHours) : "·"}
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-right font-mono font-bold border-l border-border/60 bg-slate-50/70 tabular-nums">{r.totalHours.toFixed(1)}</td>
                    <td className="px-2 py-1.5 text-right font-mono bg-slate-50/70 tabular-nums">{r.pHrsRate.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold text-emerald-700 bg-slate-50/70 tabular-nums">
                      Rs {r.otSalary.toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg w-[95vw] p-6">
          <DialogHeader className="pb-2 border-b border-border/60">
            <DialogTitle className="text-base font-bold">
              {editRow?.name} ({editRow?.employeeCode}) — {month}-{String(editDay).padStart(2, "0")}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4 text-xs pt-2">
            <div>
              <label className="block font-medium text-foreground mb-2">Quick Hour Presets</label>
              <div className="flex flex-wrap gap-2">
                {["0", "2", "4", "4.8", "6", "9"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRegularHours(preset)}
                    className={`h-8 px-3 rounded-md border font-mono font-semibold transition-colors ${
                      regularHours === preset
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-background border-border hover:bg-muted/50"
                    }`}
                  >
                    {preset}h
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Extra Hours</label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="24"
                  value={regularHours}
                  onChange={(e) => setRegularHours(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Approval Status</label>
                <select
                  value={approvalStatus}
                  onChange={(e) => setApprovalStatus(e.target.value as "APPROVED" | "PENDING" | "NOT_CONFIRMED")}
                  className="w-full h-9 px-3 border border-border rounded-md bg-background text-xs"
                >
                  <option value="APPROVED">Approved</option>
                  <option value="PENDING">Pending</option>
                  <option value="NOT_CONFIRMED">Not Confirmed</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg border border-amber-300 bg-amber-50/70">
              <label htmlFor="dayNightCheck" className="flex items-center gap-2.5 font-semibold text-amber-950 cursor-pointer">
                <input id="dayNightCheck" type="checkbox" checked={isDayNight} onChange={(e) => setIsDayNight(e.target.checked)} />
                DAY + NIGHT Double Shift (+12h)
              </label>
              <span className="font-mono font-bold text-sm text-amber-950">
                Total: {(Number(regularHours || 0) + (isDayNight ? 12 : 0)).toFixed(1)}h
              </span>
            </div>
            <div>
              <label className="block font-medium text-foreground mb-1.5">Remarks</label>
              <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional remark" className="h-9 text-xs" />
            </div>
            <DialogFooter className="pt-3 border-t border-border/60 gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} className="h-9 px-4">Cancel</Button>
              <Button type="submit" disabled={saving} className="h-9 px-5 bg-slate-900 text-white hover:bg-slate-800">
                {saving ? "Saving..." : "Save OT"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
