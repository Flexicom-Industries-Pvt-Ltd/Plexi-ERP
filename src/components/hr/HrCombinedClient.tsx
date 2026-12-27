"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  Download,
  FileDown,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  Paintbrush2,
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
import { exportHrExcel, generateHrReportHtml, printOrSaveHrHtml } from "@/lib/hr/hr-export-print";
import {
  HrCountBadge,
  HrEmployeeIdentity,
  HrPageHeader,
  HrPageShell,
  HrSearchInput,
  HrSegmentedTabs,
} from "./HrUiPrimitives";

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

const VIEW_MODES = [
  { key: "MARKING", label: "Marking" },
  { key: "COMBINED", label: "With Hours" },
] as const;

const ATT_CODES = ["A", "B", "A-PM", "B-PM", "PH", "OD", "ABIR", "ABNOR", "LEAVE"] as const;

function getCodeStyle(code?: string): string {
  const c = (code || "").toUpperCase();
  if (c === "A-PM" || c === "B-PM") return "bg-amber-50 text-amber-800 font-semibold";
  if (c === "ABIR" || c === "ABNOR") return "bg-rose-50 text-rose-700 font-semibold";
  if (c === "OD" || c === "PH") return "bg-indigo-50 text-indigo-700 font-semibold";
  if (c === "A") return "bg-emerald-50/90 text-emerald-700 font-semibold";
  if (c === "B") return "bg-sky-50/90 text-sky-700 font-semibold";
  if (c === "LEAVE" || c === "LEFT") return "bg-violet-50 text-violet-700 font-medium";
  return "";
}

function getDotColor(code: string): string {
  if (code === "A-PM" || code === "B-PM") return "bg-amber-500";
  if (code === "ABIR" || code === "ABNOR") return "bg-rose-500";
  if (code === "OD" || code === "PH") return "bg-indigo-500";
  if (code === "A") return "bg-emerald-500";
  if (code === "B") return "bg-sky-500";
  return "bg-violet-500";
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

  const sundaySet = useMemo(() => {
    const [yStr, mStr] = month.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const s = new Set<number>();
    if (!y || !m) return s;
    for (let d = 1; d <= daysInMonth; d++) {
      if (new Date(y, m - 1, d).getDay() === 0) s.add(d);
    }
    return s;
  }, [month, daysInMonth]);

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
    <HrPageShell expanded={expanded}>
      <HrPageHeader
        icon={CalendarDays}
        eyebrow="Monthly Attendance Matrix"
        title={`Combined & Marking Sheet (${month})`}
        badge={<HrCountBadge>{rows.length} staff</HrCountBadge>}
        actions={
          <>
            <HrSegmentedTabs
              items={VIEW_MODES}
              value={viewMode}
              onChange={(v) => setViewMode(v)}
              size="xs"
            />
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
          </>
        }
      />

      {/* Unified Command & Paint Brush Dock */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3.5 py-2.5 flex flex-col gap-2.5 shrink-0">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <HrSegmentedTabs items={CATEGORIES} value={category} onChange={setCategory} size="xs" />

          <div className="flex items-center gap-2 shrink-0">
            <Input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-9 w-40 rounded-xl text-xs bg-slate-50/70 border-slate-200/80 font-medium"
            />
            <HrSearchInput value={search} onChange={setSearch} className="w-48 sm:w-56" />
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

        {canUpdate && (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-slate-100 no-scrollbar">
            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400 mr-1.5 shrink-0">
              <Paintbrush2 className="h-3 w-3 text-sky-500" />
              Paint Mode:
            </span>
            <button
              type="button"
              onClick={() => setQuickBrush(null)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
                quickBrush === null
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              Popup Inspector
            </button>
            {ATT_CODES.map((c) => {
              const active = quickBrush === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setQuickBrush(active ? null : c)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap border transition-all cursor-pointer ${
                    active
                      ? `ring-2 ring-sky-500/40 border-sky-400 shadow-2xs ${getCodeStyle(c)}`
                      : "border-slate-200/80 bg-slate-50/70 hover:bg-white text-slate-700"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${getDotColor(c)}`} />
                  {c}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Matrix Container */}
      <div
        className={`${
          expanded ? "flex-1 min-h-0" : "max-h-[68vh]"
        } rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col`}
      >
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">
            Loading attendance matrix...
          </div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No employees found matching filter.
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[11px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs text-slate-500">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-50/95 px-3 py-2.5 font-semibold text-[10.5px] uppercase tracking-[0.06em] border-b border-r border-slate-200/80 min-w-[235px] shadow-[4px_0_12px_-4px_rgba(15,23,42,0.06)]">
                    Employee
                  </th>
                  {dayNumbers.map((d) => {
                    const isSun = sundaySet.has(d);
                    return (
                      <th
                        key={d}
                        className={`px-1 py-2 text-center font-semibold border-b border-r border-slate-200/70 min-w-[36px] tabular-nums ${
                          isSun ? "bg-sky-50/50 text-sky-700" : ""
                        }`}
                      >
                        <div>{d}</div>
                        {isSun && (
                          <div className="text-[8px] font-bold tracking-wider uppercase text-sky-500">
                            SUN
                          </div>
                        )}
                      </th>
                    );
                  })}
                  <th className="px-2.5 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-l border-r border-slate-200/80 bg-slate-100/80 min-w-[58px]">
                    Pres.
                  </th>
                  <th className="px-2 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-r border-slate-200/80 bg-slate-100/80 min-w-[46px]">
                    Days
                  </th>
                  <th className="px-2 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-r border-slate-200/80 bg-slate-100/80 min-w-[48px]">
                    Diff
                  </th>
                  <th className="px-2.5 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-slate-200/80 bg-slate-100/80 min-w-[54px]">
                    Hrs
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employeeCode} className="group hover:bg-sky-50/30 transition-colors">
                    <td className="sticky left-0 z-10 bg-white group-hover:bg-sky-50/40 px-3 py-1.5 border-b border-r border-slate-200/80 shadow-[4px_0_12px_-4px_rgba(15,23,42,0.06)]">
                      <HrEmployeeIdentity
                        compact
                        code={r.employeeCode}
                        name={r.name}
                        subtitle={r.designation}
                      />
                    </td>
                    {dayNumbers.map((d) => {
                      const cell = r.days[d];
                      const isSun = sundaySet.has(d);
                      return (
                        <td
                          key={d}
                          onClick={() => void handleCellClick(r, d)}
                          title={
                            cell
                              ? `${cell.code} • ${cell.workHours}h (${cell.presentDayCredit}d)`
                              : "Click to mark"
                          }
                          className={`px-0.5 py-1 text-center border-b border-r border-slate-100 select-none transition-all ${
                            canUpdate
                              ? "cursor-pointer hover:ring-1 hover:ring-inset hover:ring-sky-400"
                              : ""
                          } ${
                            cell ? getCodeStyle(cell.code) : isSun ? "bg-slate-50/60" : ""
                          }`}
                        >
                          {cell ? (
                            <div className="leading-tight">
                              <div className="text-[10.5px]">{cell.code}</div>
                              {viewMode === "COMBINED" && cell.workHours > 0 && (
                                <div className="text-[9px] opacity-75 font-mono">
                                  {cell.workHours}h
                                </div>
                              )}
                            </div>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-slate-900 border-b border-l border-r border-slate-200/80 bg-slate-50/60 tabular-nums">
                      {r.presentDays.toFixed(2)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-700 border-b border-r border-slate-200/80 bg-slate-50/60 tabular-nums">
                      {r.markedDaysCount}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono border-b border-r border-slate-200/80 bg-slate-50/60 tabular-nums">
                      <span
                        className={
                          Math.abs(r.checkDiff) > 0.05
                            ? "text-amber-700 font-semibold"
                            : "text-slate-300"
                        }
                      >
                        {r.checkDiff.toFixed(2)}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 border-b border-slate-200/80 bg-slate-50/60 tabular-nums">
                      {r.totalWorkHours.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sleek Day Cell Editor Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg w-[95vw] p-0 rounded-2xl border-slate-200/80 shadow-2xl overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              {editRow?.name} ({editRow?.employeeCode}) — {month}-{String(editDay).padStart(2, "0")}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveModal} className="p-6 space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-2">Attendance Code</label>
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
                    className={`h-9 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                      editCode === c
                        ? `ring-2 ring-sky-500/40 border-sky-400 ${getCodeStyle(c)}`
                        : "border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Hours Worked</label>
                <Input
                  type="number"
                  step="0.25"
                  value={editHours}
                  onChange={(e) => setEditHours(e.target.value)}
                  disabled={editCode === "ABIR" || editCode === "ABNOR" || editCode === "LEAVE"}
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Remark</label>
                <Input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Optional remark"
                  className="h-9 rounded-xl text-xs"
                />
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
                {saving ? "Saving..." : "Save Mark"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </HrPageShell>
  );
}
