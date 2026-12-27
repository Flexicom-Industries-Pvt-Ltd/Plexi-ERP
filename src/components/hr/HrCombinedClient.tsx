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
  if (c === "A-PM" || c === "B-PM") return "bg-yellow-200 text-slate-900 font-bold border-yellow-400";
  if (c === "ABIR" || c === "ABNOR") return "bg-rose-600 text-white font-bold";
  if (c === "OD" || c === "PH") return "bg-indigo-100 text-indigo-800 font-semibold";
  if (c === "A") return "bg-emerald-50 text-emerald-800 font-semibold";
  if (c === "B") return "bg-sky-50 text-sky-800 font-semibold";
  if (c === "LEAVE" || c === "LEFT") return "bg-slate-200 text-slate-700";
  return "text-muted-foreground";
}

export function HrCombinedClient() {
  const { canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [month, setMonth] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7)
  );
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"COMBINED" | "MARKING">("MARKING");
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

  const openCellEditor = (row: CombinedRow, day: number) => {
    if (!canUpdate) return;
    const existing = row.days[day];
    setEditRow(row);
    setEditDay(day);
    setEditCode(existing?.code || "A");
    setEditHours(existing ? String(existing.workHours) : String(row.shiftHours || 12));
    setEditNote("");
    setEditOpen(true);
  };

  const handleSaveCell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    setSaving(true);
    try {
      const dateStr = `${month}-${String(editDay).padStart(2, "0")}`;
      const isAbsent = editCode === "ABIR" || editCode === "ABNOR" || editCode === "LEAVE";
      const res = await fetch("/api/hr/combined", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateStr,
          employeeCode: editRow.employeeCode,
          attendanceCode: editCode,
          workHours: isAbsent ? 0 : Number(editHours) || editRow.shiftHours || 12,
          note: editNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Save failed");
      }
      toast.success(`Saved ${editCode} on ${dateStr} for ${editRow.name}`);
      setEditOpen(false);
      await loadData();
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
    <div className={expanded ? "fixed inset-0 z-50 bg-background p-4 overflow-auto space-y-3" : "space-y-4"}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-slate-700" />
            Combined &amp; Marking Sheet ({month})
          </h1>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex rounded-md border border-border p-0.5 bg-muted/40">
            <button
              type="button"
              onClick={() => setViewMode("MARKING")}
              className={`px-2.5 py-1 text-xs rounded font-medium ${
                viewMode === "MARKING" ? "bg-background shadow-2xs text-foreground" : "text-muted-foreground"
              }`}
            >
              Marking Sheet
            </button>
            <button
              type="button"
              onClick={() => setViewMode("COMBINED")}
              className={`px-2.5 py-1 text-xs rounded font-medium ${
                viewMode === "COMBINED" ? "bg-background shadow-2xs text-foreground" : "text-muted-foreground"
              }`}
            >
              With Hours
            </button>
          </div>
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

      {/* Filters */}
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
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-8 w-36 text-xs"
          />
          <div className="relative w-48">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID / name"
              className="pl-8 h-8 text-xs"
            />
          </div>
          <Button variant="outline" size="icon" onClick={loadData} className="h-8 w-8">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      <Card className="border-border/60 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-muted-foreground">Loading monthly attendance grid...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-muted-foreground">No employees found for selected filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead className="bg-muted/50 text-muted-foreground border-b border-border/60">
                <tr>
                  <th className="sticky left-0 z-10 bg-muted/95 px-2.5 py-2 border-r border-border/50 min-w-[76px]">ID</th>
                  <th className="sticky left-[76px] z-10 bg-muted/95 px-2.5 py-2 border-r border-border/50 min-w-[150px]">Employee</th>
                  {dayNumbers.map((d) => (
                    <th key={d} className="px-1 py-2 text-center border-r border-border/40 min-w-[36px] tabular-nums">
                      {d}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right font-bold border-l border-border/60 bg-slate-50">Present</th>
                  <th className="px-2 py-2 text-right font-bold bg-slate-50">Days</th>
                  <th className="px-2 py-2 text-right font-bold bg-slate-50">Diff</th>
                  <th className="px-2 py-2 text-right font-bold bg-slate-50">Hrs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {rows.map((r) => (
                  <tr key={r.employeeCode} className="hover:bg-muted/20">
                    <td className="sticky left-0 z-10 bg-card px-2.5 py-1.5 font-mono font-semibold border-r border-border/50">
                      {r.employeeCode}
                    </td>
                    <td className="sticky left-[76px] z-10 bg-card px-2.5 py-1.5 border-r border-border/50">
                      <div className="font-semibold truncate max-w-[145px]">{r.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate max-w-[145px]">{r.designation}</div>
                    </td>
                    {dayNumbers.map((d) => {
                      const cell = r.days[d];
                      return (
                        <td
                          key={d}
                          onClick={() => openCellEditor(r, d)}
                          title={cell ? `${cell.code} • ${cell.workHours}h (${cell.presentDayCredit}d)` : "Click to mark"}
                          className={`px-0.5 py-1 text-center border-r border-border/40 select-none ${
                            canUpdate ? "cursor-pointer hover:ring-1 hover:ring-slate-900" : ""
                          } ${getCodeStyle(cell?.code)}`}
                        >
                          {cell ? (
                            <div>
                              <div className="leading-tight">{cell.code}</div>
                              {viewMode === "COMBINED" && cell.workHours > 0 && (
                                <div className="text-[9px] opacity-80 font-mono">{cell.workHours}h</div>
                              )}
                            </div>
                          ) : (
                            <span className="opacity-30">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-2 py-1.5 text-right font-mono font-bold border-l border-border/60 bg-slate-50/70 tabular-nums">
                      {r.presentDays.toFixed(2)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono bg-slate-50/70 tabular-nums">{r.markedDaysCount}</td>
                    <td className="px-2 py-1.5 text-right font-mono bg-slate-50/70 tabular-nums">
                      <span className={Math.abs(r.checkDiff) > 0.05 ? "text-amber-700 font-semibold" : "text-muted-foreground"}>
                        {r.checkDiff.toFixed(2)}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono bg-slate-50/70 tabular-nums">{r.totalWorkHours.toFixed(1)}</td>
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
          <form onSubmit={handleSaveCell} className="space-y-4 text-xs pt-2">
            <div>
              <label className="block font-medium text-foreground mb-2">Quick Mark Code</label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {ATT_CODES.map((c) => {
                  const selected = editCode === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setEditCode(c);
                        if (c === "ABIR" || c === "ABNOR" || c === "LEAVE") setEditHours("0");
                        else setEditHours(String(editRow?.shiftHours || 12));
                      }}
                      className={`h-9 rounded-md border text-xs font-bold transition-all ${
                        selected
                          ? "ring-2 ring-slate-900 border-slate-900 scale-[1.02] " + getCodeStyle(c)
                          : "border-border bg-background hover:bg-muted/50"
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Hours Worked</label>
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
                <label className="block font-medium text-foreground mb-1.5">Remark</label>
                <Input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Optional remark"
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <DialogFooter className="pt-3 border-t border-border/60 gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} className="h-9 px-4">Cancel</Button>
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
