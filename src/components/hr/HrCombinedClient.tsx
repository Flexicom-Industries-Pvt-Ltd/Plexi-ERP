"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Download, FileDown, Maximize2, Minimize2, Printer, RefreshCw, Search } from "lucide-react";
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

interface DayCell {
  code: string;
  shiftName: string | null;
  workHours: number;
  overtimeHours: number;
  presentDayCredit: number;
  isPunchMissing: boolean;
  isRegularized: boolean;
}

interface CombinedRow {
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  category: string;
  status: string;
  payType: "MONTHLY" | "DAILY";
  baseSalary: number;
  shiftHours: number;
  totalWorkHours: number;
  presentDays: number;
  markedDaysCount: number;
  checkDiff: number;
  totalOtHours: number;
  days: Record<number, DayCell>;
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

const ATT_CODES = ["A", "B", "A-PM", "B-PM", "PH", "OD", "ABIR", "ABNOR", "LEAVE"] as const;

function getCodeStyle(code?: string): string {
  const c = (code || "").toUpperCase();
  if (c === "A-PM" || c === "B-PM") return "bg-amber-100 text-amber-950 font-semibold";
  if (c === "ABIR" || c === "ABNOR") return "bg-rose-600 text-white font-semibold";
  if (c === "OD" || c === "PH") return "bg-indigo-50 text-indigo-700 font-semibold";
  if (c === "A") return "bg-emerald-50 text-emerald-800 font-semibold";
  if (c === "B") return "bg-sky-50 text-sky-800 font-semibold";
  if (c === "LEAVE" || c === "LEFT") return "bg-slate-100 text-slate-600 font-medium";
  return "";
}

export function HrCombinedClient() {
  const { canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [month, setMonth] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7)
  );
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"COMBINED" | "MARKING">("MARKING");
  const [quickBrush, setQuickBrush] = useState<string | null>(null);
  const [daysInMonth, setDaysInMonth] = useState(31);
  const [rows, setRows] = useState<CombinedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  // Quick-edit cell modal
  const [editOpen, setEditOpen] = useState(false);
  const [editRow, setEditRow] = useState<CombinedRow | null>(null);
  const [editDay, setEditDay] = useState<number>(1);
  const [editCode, setEditCode] = useState<string>("A");
  const [editHours, setEditHours] = useState<string>("12");
  const [editNote, setEditNote] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editOpen) {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, editOpen]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/hr/combined", window.location.origin);
      url.searchParams.set("month", month);
      url.searchParams.set("category", category);
      if (search.trim()) url.searchParams.set("search", search.trim());
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json.data ?? json;
        setDaysInMonth(d.daysInMonth || 31);
        setRows(d.rows || []);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load Combined Sheet");
    } finally {
      setLoading(false);
    }
  }, [month, category, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const saveCell = async (row: CombinedRow, day: number, code: string, hours: number, note?: string) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const isAbsent = code === "ABIR" || code === "ABNOR" || code === "LEAVE";
    const finalHours = isAbsent ? 0 : hours;

    setRows((prev) =>
      prev.map((r) => {
        if (r.employeeCode !== row.employeeCode) return r;
        const nextDays = {
          ...r.days,
          [day]: {
            code,
            shiftName: code.startsWith("B") ? "Night" : "Day",
            workHours: finalHours,
            overtimeHours: r.days[day]?.overtimeHours ?? 0,
            presentDayCredit: Number((finalHours / 12).toFixed(4)),
            isPunchMissing: code.endsWith("-PM"),
            isRegularized: true,
          },
        };
        let totalHrs = 0;
        let present = 0;
        let marked = 0;
        Object.values(nextDays).forEach((c) => {
          totalHrs += c.workHours;
          present += c.presentDayCredit;
          if (["A", "B", "PH", "OD", "A-PM", "B-PM"].includes(c.code)) marked += 1;
        });
        const roundedP = Number(present.toFixed(2));
        return {
          ...r,
          days: nextDays,
          totalWorkHours: Number(totalHrs.toFixed(2)),
          presentDays: roundedP,
          markedDaysCount: marked,
          checkDiff: Number((marked - roundedP).toFixed(2)),
        };
      })
    );

    const res = await fetch("/api/hr/combined", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: dateStr,
        employeeCode: row.employeeCode,
        attendanceCode: code,
        workHours: finalHours,
        note: note || undefined,
      }),
    });
    const json = await res.json();
    if (!res.ok || json?.error) {
      await loadData();
      throw new Error(json?.error?.message || json?.error || "Save failed");
    }
  };

  const handleCellClick = async (row: CombinedRow, day: number) => {
    if (!canUpdate) return;
    if (quickBrush) {
      try {
        const hrs =
          quickBrush === "ABIR" || quickBrush === "ABNOR" || quickBrush === "LEAVE"
            ? 0
            : row.shiftHours || 12;
        await saveCell(row, day, quickBrush, hrs);
      } catch (err: any) {
        toast.error(err?.message || "Failed to mark cell");
      }
      return;
    }
    const existing = row.days[day];
    setEditRow(row);
    setEditDay(day);
    setEditCode(existing?.code || "A");
    setEditHours(existing ? String(existing.workHours) : String(row.shiftHours || 12));
    setEditNote("");
    setEditOpen(true);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    setSaving(true);
    try {
      const hrs =
        editCode === "ABIR" || editCode === "ABNOR" || editCode === "LEAVE"
          ? 0
          : Number(editHours) || editRow.shiftHours || 12;
      await saveCell(editRow, editDay, editCode, hrs, editNote.trim());
      toast.success(`Marked ${editCode} for ${editRow.name}`);
      setEditOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save cell");
    } finally {
      setSaving(false);
    }
  };

  const dayNumbers = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const buildExportOpts = () => ({
    title: `${viewMode === "MARKING" ? "Marking Sheet" : "Combined Register"} — ${month}`,
    subtitle: `Category: ${category} | Employees: ${rows.length}`,
    fileName: `FLEXICOM_HR_${viewMode}_${month}_${category}`,
    headers: [
      "ID No",
      "Name",
      "Designation",
      ...dayNumbers.map(String),
      "Present Days",
      "Marked Days",
      "Diff",
      "Total Hrs",
    ],
    rows: rows.map((r) => [
      r.employeeCode,
      r.name,
      r.designation,
      ...dayNumbers.map((d) => {
        const c = r.days[d];
        if (!c) return "";
        return viewMode === "COMBINED" && c.workHours > 0 ? `${c.code} (${c.workHours}h)` : c.code;
      }),
      r.presentDays,
      r.markedDaysCount,
      r.checkDiff,
      r.totalWorkHours,
    ]),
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
      {/* Top Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="h-5 w-5 text-slate-700" />
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900">
            Combined &amp; Marking Sheet
          </h1>
          <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
            {rows.length} staff
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-100/80">
            <button
              type="button"
              onClick={() => setViewMode("MARKING")}
              className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                viewMode === "MARKING" ? "bg-white shadow-2xs text-slate-900" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Marking
            </button>
            <button
              type="button"
              onClick={() => setViewMode("COMBINED")}
              className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                viewMode === "COMBINED" ? "bg-white shadow-2xs text-slate-900" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Hours
            </button>
          </div>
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
        </div>
      </div>

      {/* Filters + Quick-Mark Brush */}
      <div className="flex flex-col gap-2 shrink-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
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

          <div className="flex items-center gap-2 shrink-0">
            <Input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-8 w-44 text-xs bg-white"
            />
            <div className="relative w-48">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID or name..."
                className="pl-8 h-8 text-xs bg-white"
              />
            </div>
            <Button variant="outline" size="icon" onClick={loadData} className="h-8 w-8 bg-white">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>

        {canUpdate && (
          <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-2 rounded-lg bg-white border border-slate-200/80">
            <span className="text-[11px] font-medium text-slate-500 mr-1 shrink-0">Quick Mark:</span>
            <button
              type="button"
              onClick={() => setQuickBrush(null)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                quickBrush === null ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              Popup Mode
            </button>
            {ATT_CODES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setQuickBrush(quickBrush === c ? null : c)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap border transition-all ${
                  quickBrush === c
                    ? "ring-2 ring-slate-900 border-slate-900 " + getCodeStyle(c)
                    : "border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-700"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Clean Minimalist Matrix */}
      <Card className={`${expanded ? "flex-1 min-h-0" : "max-h-[68vh]"} border-slate-200/80 bg-white rounded-xl overflow-hidden flex flex-col shadow-2xs`}>
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading attendance matrix...</div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">No employees found.</div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[11px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-slate-50 text-slate-600">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-50 px-2.5 py-2 font-semibold border-b border-r border-slate-200 min-w-[74px]">
                    ID
                  </th>
                  <th className="sticky left-[74px] z-30 bg-slate-50 px-2.5 py-2 font-semibold border-b border-r border-slate-200 min-w-[155px]">
                    Employee
                  </th>
                  {dayNumbers.map((d) => (
                    <th key={d} className="px-1 py-2 text-center font-medium border-b border-r border-slate-200/80 min-w-[34px] tabular-nums">
                      {d}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right font-semibold border-b border-l border-r border-slate-200 bg-slate-100/80 min-w-[56px]">
                    Pres.
                  </th>
                  <th className="px-2 py-2 text-right font-semibold border-b border-r border-slate-200 bg-slate-100/80 min-w-[46px]">
                    Days
                  </th>
                  <th className="px-2 py-2 text-right font-semibold border-b border-r border-slate-200 bg-slate-100/80 min-w-[48px]">
                    Diff
                  </th>
                  <th className="px-2 py-2 text-right font-semibold border-b border-slate-200 bg-slate-100/80 min-w-[52px]">
                    Hrs
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employeeCode} className="group hover:bg-slate-50/70">
                    <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 px-2.5 py-1.5 font-mono font-semibold text-slate-800 border-b border-r border-slate-200/80">
                      {r.employeeCode}
                    </td>
                    <td className="sticky left-[74px] z-10 bg-white group-hover:bg-slate-50 px-2.5 py-1.5 border-b border-r border-slate-200/80">
                      <div className="font-medium text-slate-900 truncate max-w-[150px]">{r.name}</div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[150px]">{r.designation}</div>
                    </td>
                    {dayNumbers.map((d) => {
                      const cell = r.days[d];
                      return (
                        <td
                          key={d}
                          onClick={() => void handleCellClick(r, d)}
                          title={cell ? `${cell.code} • ${cell.workHours}h (${cell.presentDayCredit}d)` : "Click to mark"}
                          className={`px-0.5 py-1 text-center border-b border-r border-slate-100 select-none transition-colors ${
                            canUpdate ? "cursor-pointer hover:bg-slate-100" : ""
                          } ${getCodeStyle(cell?.code)}`}
                        >
                          {cell ? (
                            <div className="leading-tight">
                              <div>{cell.code}</div>
                              {viewMode === "COMBINED" && cell.workHours > 0 && (
                                <div className="text-[9px] opacity-75 font-mono">{cell.workHours}h</div>
                              )}
                            </div>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900 border-b border-l border-r border-slate-200/80 bg-slate-50/50 tabular-nums">
                      {r.presentDays.toFixed(2)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-700 border-b border-r border-slate-200/80 bg-slate-50/50 tabular-nums">
                      {r.markedDaysCount}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono border-b border-r border-slate-200/80 bg-slate-50/50 tabular-nums">
                      <span className={Math.abs(r.checkDiff) > 0.05 ? "text-amber-700 font-semibold" : "text-slate-400"}>
                        {r.checkDiff.toFixed(2)}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-700 border-b border-slate-200/80 bg-slate-50/50 tabular-nums">
                      {r.totalWorkHours.toFixed(1)}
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
          <DialogHeader className="pb-3 border-b border-slate-200">
            <DialogTitle className="text-base font-semibold">
              {editRow?.name} ({editRow?.employeeCode}) — {month}-{String(editDay).padStart(2, "0")}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveModal} className="space-y-4 text-xs pt-2">
            <div>
              <label className="block font-medium text-slate-700 mb-2">Attendance Code</label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {ATT_CODES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setEditCode(c);
                      if (c === "ABIR" || c === "ABNOR" || c === "LEAVE") setEditHours("0");
                      else setEditHours(String(editRow?.shiftHours || 12));
                    }}
                    className={`h-9 rounded-md border text-xs font-semibold transition-all ${
                      editCode === c
                        ? "ring-2 ring-slate-900 border-slate-900 " + getCodeStyle(c)
                        : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Hours Worked</label>
                <Input
                  type="number"
                  step="0.25"
                  value={editHours}
                  onChange={(e) => setEditHours(e.target.value)}
                  disabled={editCode === "ABIR" || editCode === "ABNOR" || editCode === "LEAVE"}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Remark</label>
                <Input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Optional remark"
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <DialogFooter className="pt-3 border-t border-slate-200 gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} className="h-9 px-4">
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="h-9 px-5 bg-slate-900 text-white hover:bg-slate-800">
                {saving ? "Saving..." : "Save Mark"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
