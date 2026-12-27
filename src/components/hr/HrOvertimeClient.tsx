"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Timer,
  Download,
  FileDown,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  Users,
  Clock,
  IndianRupee,
  Zap,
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
  HrStatCard,
  hrSelectClassName,
} from "./HrUiPrimitives";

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

const QUICK_PRESETS = [
  { label: "2h", hrs: 2, dn: false },
  { label: "4h", hrs: 4, dn: false },
  { label: "4.8h", hrs: 4.8, dn: false },
  { label: "9h", hrs: 9, dn: false },
  { label: "D+N (12h)", hrs: 0, dn: true },
  { label: "Clear", hrs: 0, dn: false },
];

export function HrOvertimeClient() {
  const { canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const [month, setMonth] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7)
  );
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [quickBrush, setQuickBrush] = useState<(typeof QUICK_PRESETS)[number] | null>(null);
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
  const [approvalStatus, setApprovalStatus] = useState<"APPROVED" | "PENDING" | "NOT_CONFIRMED">(
    "APPROVED"
  );
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editOpen) setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, editOpen]);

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

  const saveOtCell = async (
    row: OtRow,
    day: number,
    regHrs: number,
    dn: boolean,
    status: "APPROVED" | "PENDING" | "NOT_CONFIRMED" = "APPROVED",
    remarkText?: string | null
  ) => {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    const res = await fetch("/api/hr/overtime", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: dateStr,
        employeeCode: row.employeeCode,
        regularOtHours: regHrs,
        isDayPlusNight: dn,
        doubleShiftHours: dn ? 12 : 0,
        approvalStatus: status,
        remarks: remarkText || null,
      }),
    });
    const json = await res.json();
    if (!res.ok || json?.error) {
      throw new Error(json?.error?.message || json?.error || "Failed to save OT");
    }
    await loadData();
  };

  const handleCellClick = async (row: OtRow, day: number) => {
    if (!canUpdate) return;
    if (quickBrush) {
      try {
        await saveOtCell(
          row,
          day,
          quickBrush.hrs,
          quickBrush.dn,
          "APPROVED",
          quickBrush.dn ? "DAY+NIGHT" : null
        );
      } catch (err: any) {
        toast.error(err?.message || "Save failed");
      }
      return;
    }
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
      await saveOtCell(
        editRow,
        editDay,
        Number(regularHours) || 0,
        isDayNight,
        approvalStatus,
        remarks.trim() || null
      );
      toast.success(`Saved OT for ${editRow.name}`);
      setEditOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const dayNumbers = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const buildExportOpts = () => ({
    title: `Overtime Register — ${month}`,
    subtitle: `Staff w/ OT: ${kpis.employeesWithOt} | Total Hrs: ${kpis.totalOtHours}h | OT Salary: Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}`,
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
    <HrPageShell expanded={expanded}>
      <HrPageHeader
        icon={Timer}
        eyebrow="Extra Hours & Double Shifts"
        title={`Overtime Register (${month})`}
        badge={
          <HrCountBadge>
            {kpis.totalOtHours.toFixed(1)}h • Rs {kpis.totalOtSalary.toLocaleString("en-IN")}
          </HrCountBadge>
        }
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
          </>
        }
      />

      {!expanded && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
          <HrStatCard
            label="Staff With Overtime"
            value={kpis.employeesWithOt}
            unit="employees"
            icon={Users}
            tone="slate"
          />
          <HrStatCard
            label="Confirmed OT Hours"
            value={kpis.totalOtHours.toFixed(1)}
            unit="hrs"
            icon={Clock}
            tone="sky"
          />
          <HrStatCard
            label="Total OT Liability"
            value={`Rs ${kpis.totalOtSalary.toLocaleString("en-IN")}`}
            icon={IndianRupee}
            tone="emerald"
          />
        </div>
      )}

      {/* Command & Quick Preset Bar */}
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
              <Zap className="h-3 w-3 text-amber-500" />
              Quick OT:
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
            {QUICK_PRESETS.map((p) => {
              const active = quickBrush?.label === p.label;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setQuickBrush(active ? null : p)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold whitespace-nowrap border transition-all cursor-pointer ${
                    active
                      ? "ring-2 ring-sky-500/40 border-sky-400 bg-sky-50 text-sky-900"
                      : p.dn
                      ? "border-amber-200/80 bg-amber-50/70 hover:bg-amber-100/70 text-amber-900"
                      : "border-slate-200/80 bg-slate-50/70 hover:bg-white text-slate-700"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Overtime Matrix */}
      <div
        className={`${
          expanded ? "flex-1 min-h-0" : "max-h-[64vh]"
        } rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col`}
      >
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading Overtime Register...</div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[11px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs text-slate-500">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-50/95 px-3 py-2.5 font-semibold text-[10.5px] uppercase tracking-[0.06em] border-b border-r border-slate-200/80 min-w-[230px] shadow-[4px_0_12px_-4px_rgba(15,23,42,0.06)]">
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
                  <th className="px-2.5 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-l border-r border-slate-200/80 bg-slate-100/80 min-w-[54px]">
                    Hrs
                  </th>
                  <th className="px-2 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-r border-slate-200/80 bg-slate-100/80 min-w-[54px]">
                    Rate
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold text-[10px] uppercase tracking-wider border-b border-slate-200/80 bg-slate-100/80 min-w-[82px]">
                    OT Pay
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
                      const c = r.days[d];
                      const isSun = sundaySet.has(d);
                      const style = !c
                        ? isSun
                          ? "bg-slate-50/60"
                          : ""
                        : c.approvalStatus === "NOT_CONFIRMED"
                        ? "bg-rose-50 text-rose-700 line-through"
                        : c.isDayPlusNight
                        ? "bg-amber-50 text-amber-800 font-semibold"
                        : "bg-emerald-50/90 text-emerald-700 font-semibold";
                      return (
                        <td
                          key={d}
                          onClick={() => void handleCellClick(r, d)}
                          title={
                            c
                              ? `${c.totalOtHours}h${c.isDayPlusNight ? " (DAY+NIGHT)" : ""} • ${c.approvalStatus}`
                              : "Click to enter OT"
                          }
                          className={`px-0.5 py-1 text-center border-b border-r border-slate-100 font-mono tabular-nums transition-all ${
                            canUpdate
                              ? "cursor-pointer hover:ring-1 hover:ring-inset hover:ring-sky-400"
                              : ""
                          } ${style}`}
                        >
                          {c ? (c.isDayPlusNight ? `${c.totalOtHours}*` : c.totalOtHours) : null}
                        </td>
                      );
                    })}
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-slate-900 border-b border-l border-r border-slate-200/80 bg-slate-50/60 tabular-nums">
                      {r.totalHours.toFixed(1)}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-500 border-b border-r border-slate-200/80 bg-slate-50/60 tabular-nums">
                      {r.pHrsRate.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono font-bold text-emerald-700 border-b border-slate-200/80 bg-slate-50/60 tabular-nums">
                      Rs {r.otSalary.toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* OT Editor Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg w-[95vw] p-0 rounded-2xl border-slate-200/80 shadow-2xl overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              {editRow?.name} ({editRow?.employeeCode}) — {month}-{String(editDay).padStart(2, "0")}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-2">Quick Hour Presets</label>
              <div className="flex flex-wrap gap-2">
                {["0", "2", "4", "4.8", "6", "9"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRegularHours(preset)}
                    className={`h-8 px-3 rounded-xl border font-mono font-semibold transition-all cursor-pointer ${
                      regularHours === preset
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white border-slate-200/80 hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    {preset}h
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Extra Hours</label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="24"
                  value={regularHours}
                  onChange={(e) => setRegularHours(e.target.value)}
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Approval Status</label>
                <select
                  value={approvalStatus}
                  onChange={(e) =>
                    setApprovalStatus(e.target.value as "APPROVED" | "PENDING" | "NOT_CONFIRMED")
                  }
                  className={`w-full ${hrSelectClassName}`}
                >
                  <option value="APPROVED">Approved</option>
                  <option value="PENDING">Pending</option>
                  <option value="NOT_CONFIRMED">Not Confirmed</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between p-3.5 rounded-xl border border-amber-200/80 bg-amber-50/70">
              <label
                htmlFor="dayNightCheck"
                className="flex items-center gap-2.5 font-semibold text-amber-950 cursor-pointer"
              >
                <input
                  id="dayNightCheck"
                  type="checkbox"
                  checked={isDayNight}
                  onChange={(e) => setIsDayNight(e.target.checked)}
                />
                DAY + NIGHT Double Shift (+12h)
              </label>
              <span className="font-mono font-bold text-sm text-amber-950">
                Total: {(Number(regularHours || 0) + (isDayNight ? 12 : 0)).toFixed(1)}h
              </span>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Remarks</label>
              <Input
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional remark"
                className="h-9 rounded-xl text-xs"
              />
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
                {saving ? "Saving..." : "Save OT"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </HrPageShell>
  );
}
