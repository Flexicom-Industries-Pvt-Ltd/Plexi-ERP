"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import {
  UserCheck,
  UserX,
  Clock,
  Radio,
  Download,
  Upload,
  Calendar,
  RefreshCw,
  FileSpreadsheet,
  Pencil,
  ShieldCheck,
  MoreHorizontal,
  SlidersHorizontal,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AttendanceImportModal } from "./AttendanceImportModal";
import { BiometricTerminalControl } from "./BiometricTerminalControl";
import { toast } from "sonner";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  HrEmployeeIdentity,
  HrPageHeader,
  HrPageShell,
  HrSearchInput,
  HrSegmentedTabs,
  HrStatCard,
  hrSelectClassName,
} from "./HrUiPrimitives";

interface ShiftOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

export interface AttendanceRecord {
  id: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  shiftName: string;
  firstIn?: string;
  lunchOut?: string;
  lunchIn?: string;
  lastOut?: string;
  workHours: number;
  overtimeHours: number;
  presentDayCredit?: number;
  attendanceCode?: string;
  isPunchMissing?: boolean;
  status: "PRESENT" | "ABSENT" | "HALF_DAY" | "LATE" | "ON_DUTY" | "WEEKLY_OFF";
  isLate: boolean;
  isRegularized?: boolean;
  regularizedBy?: string;
  regularizeNote?: string;
}

interface PunchRecord {
  id: string;
  employeeCode: string;
  employeeName?: string;
  punchTime: string;
  direction: "IN" | "OUT" | "AUTO";
  verifyMode: string;
  deviceName: string;
  source: string;
}

export interface DeviceRecord {
  id: string;
  serialNumber: string;
  name: string;
  ipAddress?: string;
  location?: string;
  status: string;
  userCount: number;
  faceCount: number;
  lastLogAt?: string;
}

interface HeadcountRecord {
  id: string;
  shiftName: string;
  department: string;
  totalReported: number;
  operatorsCount: number;
  helpersCount: number;
}

type HrTab = "register" | "punches" | "headcount" | "biometrics";

const STATUS_STYLE: Record<
  AttendanceRecord["status"],
  { label: string; className: string }
> = {
  PRESENT: {
    label: "Present",
    className: "bg-emerald-500/10 text-emerald-700 border-emerald-500/20",
  },
  LATE: {
    label: "Late",
    className: "bg-amber-500/10 text-amber-700 border-amber-500/20",
  },
  HALF_DAY: {
    label: "Half Day",
    className: "bg-sky-500/10 text-sky-700 border-sky-500/20",
  },
  ON_DUTY: {
    label: "On Duty",
    className: "bg-indigo-500/10 text-indigo-700 border-indigo-500/20",
  },
  WEEKLY_OFF: {
    label: "Weekly Off",
    className: "bg-muted text-muted-foreground border-border",
  },
  ABSENT: {
    label: "Absent",
    className: "bg-rose-500/10 text-rose-700 border-rose-500/20",
  },
};

function formatIstTime(iso?: string): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(dt);
}

function toIstHhMm(iso?: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

export function HRAttendanceClient() {
  const { canCreate, canUpdate } = useModulePermissions(["HR", "SETTINGS", "DATA_CENTRE"]);
  const searchParams = useSearchParams();
  const initialTab = useMemo<HrTab>(() => {
    const raw = (searchParams.get("tab") || "").toLowerCase();
    if (raw === "punches") return "punches";
    if (raw === "headcount") return "headcount";
    if (raw === "devices" || raw === "terminal" || raw === "biometrics") {
      return "biometrics";
    }
    return "register";
  }, [searchParams]);

  const [activeTab, setActiveTab] = useState<HrTab>(initialTab);
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())
  );
  const [selectedDept, setSelectedDept] = useState<string>("ALL");
  const [selectedShift, setSelectedShift] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [isReprocessing, setIsReprocessing] = useState<boolean>(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());

  // Regularization modal state
  const [regOpen, setRegOpen] = useState<boolean>(false);
  const [regSaving, setRegSaving] = useState<boolean>(false);
  const [regCode, setRegCode] = useState<string>("");
  const [regName, setRegName] = useState<string>("");
  const [regDept, setRegDept] = useState<string>("GENERAL");
  const [regShift, setRegShift] = useState<string>("DAY");
  const [regIn, setRegIn] = useState<string>("08:00");
  const [regLunchOut, setRegLunchOut] = useState<string>("");
  const [regLunchIn, setRegLunchIn] = useState<string>("");
  const [regOut, setRegOut] = useState<string>("20:00");
  const [regAttCode, setRegAttCode] = useState<string>("A");
  const [regStatus, setRegStatus] = useState<AttendanceRecord["status"]>("PRESENT");
  const [regNote, setRegNote] = useState<string>("");

  // Data states
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [kpis, setKpis] = useState({
    totalStaff: 0,
    presentCount: 0,
    lateCount: 0,
    absentCount: 0,
    halfDayCount: 0,
    attendancePct: 0,
  });
  const [shifts, setShifts] = useState<ShiftOption[]>([]);
  const [punches, setPunches] = useState<PunchRecord[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [headcounts, setHeadcounts] = useState<HeadcountRecord[]>([]);

  const fetchAttendance = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      try {
        const url = new URL("/api/hr/attendance", window.location.origin);
        url.searchParams.set("date", selectedDate);
        if (selectedDept !== "ALL") url.searchParams.set("department", selectedDept);
        if (selectedShift !== "ALL") url.searchParams.set("shift", selectedShift);
        if (searchQuery.trim()) url.searchParams.set("search", searchQuery.trim());

        const res = await fetch(url.toString());
        const json = await res.json();
        if (res.ok && !json?.error) {
          const d = json?.data ?? json;
          setRecords(d.records || []);
          setKpis(
            d.kpis || {
              totalStaff: 0,
              presentCount: 0,
              lateCount: 0,
              absentCount: 0,
              halfDayCount: 0,
              attendancePct: 0,
            }
          );
          if (d.shifts?.length > 0) setShifts(d.shifts);
        }
      } catch (err: any) {
        if (!silent) toast.error("Error loading attendance: " + err.message);
      } finally {
        if (!silent) setIsLoading(false);
        setLastRefreshedAt(new Date());
      }
    },
    [selectedDate, selectedDept, selectedShift, searchQuery]
  );

  const fetchPunches = useCallback(async () => {
    try {
      const url = new URL("/api/hr/punches", window.location.origin);
      url.searchParams.set("date", selectedDate);
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json?.data ?? json;
        setPunches(d.punches || []);
      }
    } catch {}
  }, [selectedDate]);

  const fetchDevices = useCallback(async () => {
    try {
      const res = await fetch("/api/hr/devices");
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json?.data ?? json;
        setDevices(d.devices || []);
      }
    } catch {}
  }, []);

  const fetchHeadcounts = useCallback(async () => {
    try {
      const url = new URL("/api/hr/headcount", window.location.origin);
      url.searchParams.set("date", selectedDate);
      const res = await fetch(url.toString());
      const json = await res.json();
      if (res.ok && !json?.error) {
        const d = json?.data ?? json;
        setHeadcounts(d.headcounts || []);
      }
    } catch {}
  }, [selectedDate]);

  useEffect(() => {
    fetchAttendance();
    fetchPunches();
    fetchDevices();
    fetchHeadcounts();
  }, [fetchAttendance, fetchPunches, fetchDevices, fetchHeadcounts]);

  // Poll every 25s when visible
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchAttendance(true);
        fetchPunches();
        fetchDevices();
        fetchHeadcounts();
      }
    }, 25000);
    return () => clearInterval(timer);
  }, [fetchAttendance, fetchPunches, fetchDevices, fetchHeadcounts]);

  const handleExport = (type: "attendance" | "punches", format: "xlsx" | "csv") => {
    window.location.href = `/api/hr/export?type=${type}&format=${format}&date=${selectedDate}`;
  };

  const handleDownloadTemplate = () => {
    window.location.href = "/api/hr/template";
  };

  const openRegularizeModal = (rec?: AttendanceRecord) => {
    setRegCode(rec?.employeeCode || "");
    setRegName(rec?.employeeName || "");
    setRegDept(rec?.department || "GENERAL");
    setRegShift(rec?.shiftName || shifts[0]?.name || "DAY");
    setRegIn(toIstHhMm(rec?.firstIn) || "08:00");
    setRegLunchOut(toIstHhMm(rec?.lunchOut) || "");
    setRegLunchIn(toIstHhMm(rec?.lunchIn) || "");
    setRegOut(toIstHhMm(rec?.lastOut) || "20:00");
    setRegAttCode(rec?.attendanceCode || (rec?.shiftName?.toUpperCase().includes("NIGHT") ? "B" : "A"));
    setRegStatus(rec?.status || "ON_DUTY");
    setRegNote(rec?.regularizeNote || "");
    setRegOpen(true);
  };

  const handleReprocessDay = async () => {
    setIsReprocessing(true);
    try {
      const res = await fetch("/api/hr/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: selectedDate }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to reprocess");
      }
      toast.success(json?.data?.message || `Recalculated attendance for ${selectedDate}`);
      await Promise.all([fetchAttendance(true), fetchHeadcounts()]);
    } catch (err: any) {
      toast.error(err?.message || "Failed to reprocess date");
    } finally {
      setIsReprocessing(false);
    }
  };

  const handleRegularizeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regCode.trim() || !regNote.trim()) {
      toast.error("Employee ID and reason are required.");
      return;
    }
    setRegSaving(true);
    try {
      const clearTimes = regStatus === "ABSENT" || regStatus === "WEEKLY_OFF";
      const res = await fetch("/api/hr/attendance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: selectedDate,
          employeeCode: regCode.trim(),
          ...(regName.trim() ? { employeeName: regName.trim() } : {}),
          department: regDept.trim() || "GENERAL",
          shiftName: regShift.trim() || "DAY",
          firstInTime: clearTimes || !regIn ? null : regIn,
          lunchOutTime: clearTimes || !regLunchOut ? null : regLunchOut,
          lunchInTime: clearTimes || !regLunchIn ? null : regLunchIn,
          lastOutTime: clearTimes || !regOut ? null : regOut,
          attendanceCode: regAttCode || undefined,
          isPunchMissing: regAttCode.endsWith("-PM"),
          status: regStatus,
          note: regNote.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Regularization failed");
      }
      toast.success(`Saved regularization for ${regCode.trim()}`);
      setRegOpen(false);
      await Promise.all([fetchAttendance(true), fetchHeadcounts()]);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save regularization");
    } finally {
      setRegSaving(false);
    }
  };

  const onlineDevices = devices.filter((d) => d.status === "ONLINE").length;
  const activeFiltersCount =
    (selectedDept !== "ALL" ? 1 : 0) +
    (selectedShift !== "ALL" ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  return (
    <HrPageShell>
      <HrPageHeader
        icon={Clock}
        eyebrow="Real-Time Biometric Telemetry"
        title="Live Attendance & Punches"
        badge={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live • {onlineDevices}/{devices.length} terminals
          </span>
        }
        meta={
          <span className="text-[11px] text-slate-400">
            Synced {lastRefreshedAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
          </span>
        }
        actions={
          <>
            {canUpdate && (
              <Button
                size="sm"
                onClick={() => openRegularizeModal()}
                className="h-8 rounded-xl gap-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white shadow-xs"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Regularize</span>
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 rounded-xl gap-1.5 text-xs font-medium border-slate-200/80 bg-white hover:bg-slate-50 text-slate-700"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                    <span className="hidden xs:inline">Actions</span>
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </Button>
                }
              />
            <DropdownMenuContent align="end" className="w-56 text-xs">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Data &amp; Reports</DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => handleExport("attendance", "xlsx")}
                  className="gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                  Daily Register (.xlsx)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleExport("attendance", "csv")}
                  className="gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-sky-600" />
                  Daily Register (.csv)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleExport("punches", "xlsx")}
                  className="gap-2 cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5 text-indigo-600" />
                  Raw Punch Logs (.xlsx)
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {(canCreate || canUpdate) && (
                  <DropdownMenuItem
                    onClick={() => setIsImportModalOpen(true)}
                    className="gap-2 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                    Import Excel / CSV
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={handleDownloadTemplate}
                  className="gap-2 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  Download Sample Template
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {canUpdate && (
                  <DropdownMenuItem
                    onClick={() => void handleReprocessDay()}
                    disabled={isReprocessing}
                    className="gap-2 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isReprocessing ? "animate-spin" : ""}`} />
                    {isReprocessing ? "Recalculating..." : "Recalculate Selected Day"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={() => {
                    void fetchAttendance(false);
                    void fetchPunches();
                    void fetchDevices();
                    void fetchHeadcounts();
                  }}
                  className="gap-2 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh Data
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
        }
      />

      {/* Bento 4-Tile KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <HrStatCard
          label="Present"
          value={kpis.presentCount}
          unit={`/ ${kpis.totalStaff} (${kpis.attendancePct}%)`}
          icon={UserCheck}
          tone="emerald"
        />
        <HrStatCard
          label="Late Arrivals"
          value={kpis.lateCount}
          unit="> 15m grace"
          icon={Clock}
          tone="amber"
        />
        <HrStatCard
          label="Absent"
          value={kpis.absentCount}
          unit="no punch"
          icon={UserX}
          tone="rose"
        />
        <HrStatCard
          label="Biometric Devices"
          value={`${onlineDevices}/${devices.length}`}
          unit="online"
          icon={Radio}
          tone={devices.length > 0 && onlineDevices === devices.length ? "emerald" : "amber"}
          onClick={() => setActiveTab("biometrics")}
        />
      </div>

      {/* Unified Navigation Tabs + Compact Filters */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3.5 py-2.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <HrSegmentedTabs
            items={[
              { key: "register" as const, label: "Daily Register" },
              { key: "punches" as const, label: `Punch Logs (${punches.length})` },
              { key: "headcount" as const, label: "Shift Headcount" },
              { key: "biometrics" as const, label: `Biometrics (${devices.length})` },
            ]}
            value={activeTab}
            onChange={(t) => setActiveTab(t)}
          />

          {activeTab !== "biometrics" && (
            <div className="flex items-center gap-2 sm:hidden">
              <div className="relative flex-1">
                <Calendar className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <Input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="pl-8 h-9 rounded-xl text-xs"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setMobileFiltersOpen((v) => !v)}
                className="h-9 rounded-xl gap-1.5 text-xs shrink-0"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Filters
                {activeFiltersCount > 0 && (
                  <span className="rounded-full bg-sky-600 px-1.5 py-0.2 text-[10px] text-white">
                    {activeFiltersCount}
                  </span>
                )}
              </Button>
            </div>
          )}
        </div>

        {/* Desktop always visible / Mobile expandable clean filters */}
        {activeTab !== "biometrics" && (
          <div
            className={`${
              mobileFiltersOpen ? "grid" : "hidden sm:grid"
            } grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100`}
          >
            <div className="relative hidden sm:block">
              <Calendar className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="pl-9 h-9 rounded-xl text-xs bg-slate-50/70 border-slate-200/80"
              />
            </div>

            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className={`w-full ${hrSelectClassName}`}
            >
              <option value="ALL">All Departments</option>
              <option value="LOOM">Loom Section</option>
              <option value="TAPE_PLANT">Tape Plant</option>
              <option value="LAMINATION">Lamination</option>
              <option value="PRINTING">Printing</option>
              <option value="CONVERTEX">Convertex</option>
              <option value="VALVOMATIC">Valvomatic</option>
              <option value="SECURITY">Security &amp; Gate</option>
              <option value="ADMIN">Management &amp; Admin</option>
            </select>

            <select
              value={selectedShift}
              onChange={(e) => setSelectedShift(e.target.value)}
              className={`w-full ${hrSelectClassName}`}
            >
              <option value="ALL">All Shifts</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.startTime}–{s.endTime})
                </option>
              ))}
            </select>

            <HrSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search ID or name..."
              className="w-full"
            />
          </div>
        )}
      </div>

      {/* TAB 1: DAILY REGISTER (Responsive Mobile PWA Cards + Sleek Desktop Table) */}
      {activeTab === "register" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
            <span className="font-semibold text-slate-900">
              Attendance Register — {selectedDate}
            </span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {records.length} staff
            </span>
          </div>

          {isLoading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Loading attendance register...
            </div>
          ) : records.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No attendance records for {selectedDate} matching current filters.
            </div>
          ) : (
            <>
              {/* Mobile PWA Touch Cards */}
              <div className="divide-y divide-slate-100 md:hidden">
                {records.map((r) => {
                  const st = STATUS_STYLE[r.status] || STATUS_STYLE.PRESENT;
                  return (
                    <div
                      key={r.id}
                      onClick={canUpdate ? () => openRegularizeModal(r) : undefined}
                      className={`p-3.5 transition-colors space-y-2 ${canUpdate ? "active:bg-slate-50 cursor-pointer" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <HrEmployeeIdentity
                          code={r.employeeCode}
                          name={r.employeeName}
                          subtitle={`${r.department} • ${r.shiftName}`}
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.className}`}>
                            {st.label}
                          </span>
                          {canUpdate && <Pencil className="h-3.5 w-3.5 text-slate-400" />}
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-500 pt-0.5 pl-10">
                        <span className="font-mono tabular-nums">
                          {formatIstTime(r.firstIn)} → {formatIstTime(r.lastOut)}
                          {(r.lunchOut || r.lunchIn) && ` (L: ${formatIstTime(r.lunchOut)}–${formatIstTime(r.lunchIn)})`}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {r.workHours.toFixed(1)}h ({(r.presentDayCredit ?? r.workHours / 12).toFixed(2)}d)
                          {r.attendanceCode ? ` [${r.attendanceCode}]` : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Sleek Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-separate border-spacing-0">
                  <thead className="bg-slate-50/90 text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                    <tr>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Employee</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Dept / Shift</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">4-Punch Log (In • Lunch • Out)</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Hours / Day Credit</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Status / Code</th>
                      {canUpdate && <th className="px-4 py-3 border-b border-slate-200/80 text-right w-16 font-semibold">Edit</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {records.map((r) => {
                      const st = STATUS_STYLE[r.status] || STATUS_STYLE.PRESENT;
                      return (
                        <tr
                          key={r.id}
                          className="group hover:bg-sky-50/35 transition-colors"
                        >
                          <td className="px-4 py-2.5">
                            <HrEmployeeIdentity
                              code={r.employeeCode}
                              name={r.employeeName}
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-medium text-slate-800">{r.department}</span>
                            <span className="block text-[10.5px] text-slate-400">
                              {r.shiftName}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-800">
                            <div>{formatIstTime(r.firstIn)} → {formatIstTime(r.lastOut)}</div>
                            {(r.lunchOut || r.lunchIn) && (
                              <div className="text-[10px] text-slate-400">
                                Lunch: {formatIstTime(r.lunchOut)} → {formatIstTime(r.lunchIn)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums">
                            <span className="font-mono font-semibold text-slate-900">
                              {r.workHours.toFixed(1)}h
                            </span>
                            <span className="ml-1.5 text-[10.5px] font-mono text-sky-700">
                              ({(r.presentDayCredit ?? r.workHours / 12).toFixed(2)}d)
                            </span>
                            {r.overtimeHours > 0 && (
                              <span className="block text-[10px] text-emerald-700 font-medium">
                                +{r.overtimeHours.toFixed(1)} OT
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${st.className}`}>
                                {st.label}
                              </span>
                              {r.attendanceCode && (
                                <span
                                  className={`text-[10px] font-mono font-semibold rounded-md px-1.5 py-0.5 border ${
                                    r.attendanceCode.endsWith("-PM")
                                      ? "bg-amber-50 text-amber-800 border-amber-200"
                                      : r.attendanceCode === "ABIR" || r.attendanceCode === "ABNOR"
                                      ? "bg-rose-50 text-rose-700 border-rose-200"
                                      : "bg-slate-100 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  {r.attendanceCode}
                                </span>
                              )}
                              {r.isRegularized && (
                                <span
                                  title={r.regularizeNote || "Manually regularized"}
                                  className="text-[10px] font-medium text-slate-500 border border-slate-200 rounded-md px-1.5 py-0.5"
                                >
                                  Reg
                                </span>
                              )}
                            </div>
                          </td>
                          {canUpdate && (
                            <td className="px-4 py-2.5 text-right">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => openRegularizeModal(r)}
                                title="Regularize Attendance"
                                className="h-7 w-7 rounded-lg text-slate-400 group-hover:text-slate-900"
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
      )}

      {/* TAB 2: PUNCH LOGS */}
      {activeTab === "punches" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
            <span className="font-semibold text-slate-900">
              Punch Stream — {selectedDate}
            </span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {punches.length} punches
            </span>
          </div>

          {punches.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No biometric punches recorded for {selectedDate} yet.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 md:hidden">
                {punches.map((p) => (
                  <div key={p.id} className="p-3.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {p.employeeName || p.employeeCode}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono truncate">
                        #{p.employeeCode} • {p.deviceName || "IKOLAHA"} • {p.verifyMode || "Face"}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-semibold tabular-nums text-slate-900">
                        {formatIstTime(p.punchTime)}
                      </div>
                      <span
                        className={`inline-block mt-0.5 rounded-full border px-2 py-0.2 text-[10px] font-semibold ${
                          p.direction === "IN"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {p.direction}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-separate border-spacing-0">
                  <thead className="bg-slate-50/90 text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                    <tr>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Punch Time</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Employee</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Direction</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Verification</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Terminal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {punches.map((p) => (
                      <tr key={p.id} className="hover:bg-sky-50/35 transition-colors">
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900 tabular-nums">
                          {new Date(p.punchTime).toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-2.5">
                          <HrEmployeeIdentity
                            compact
                            code={p.employeeCode}
                            name={p.employeeName || p.employeeCode}
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                              p.direction === "IN"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-amber-50 text-amber-700 border-amber-200"
                            }`}
                          >
                            {p.direction}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {p.verifyMode || "Face"}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 font-medium">
                          {p.deviceName || "IKOLAHA FACTORY"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: SHIFT HEADCOUNT */}
      {activeTab === "headcount" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
            <span className="font-semibold text-slate-900">
              Shift Headcount Rollup — {selectedDate}
            </span>
            <span className="text-slate-400">Synced with floor handovers</span>
          </div>

          {headcounts.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No shift headcount generated for {selectedDate} yet.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 md:hidden">
                {headcounts.map((h) => (
                  <div key={h.id} className="p-3.5 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{h.department}</p>
                      <p className="text-[11px] text-slate-400">
                        {h.shiftName} • {h.operatorsCount} ops • {h.helpersCount} helpers
                      </p>
                    </div>
                    <span className="text-sm font-mono font-bold tabular-nums text-slate-900">
                      {h.totalReported} staff
                    </span>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-separate border-spacing-0">
                  <thead className="bg-slate-50/90 text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                    <tr>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Department</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Shift</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Operators</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">Helpers</th>
                      <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">Total Reported</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {headcounts.map((h) => (
                      <tr key={h.id} className="hover:bg-sky-50/35 transition-colors">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {h.department}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">{h.shiftName}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{h.operatorsCount}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{h.helpersCount}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                          {h.totalReported}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: UNIFIED BIOMETRICS */}
      {activeTab === "biometrics" && (
        <BiometricTerminalControl devices={devices} onDevicesChanged={fetchDevices} />
      )}

      {/* Regularize Dialog */}
      <Dialog open={regOpen} onOpenChange={setRegOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] p-0 rounded-2xl border-slate-200/80 shadow-2xl overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/60">
            <DialogTitle className="text-base font-bold text-slate-900">
              Regularize Attendance — {selectedDate}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleRegularizeSubmit} className="p-6 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Employee ID *</label>
                <Input
                  value={regCode}
                  onChange={(e) => setRegCode(e.target.value)}
                  placeholder="e.g. S-7160"
                  required
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Name</label>
                <Input
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Employee Name"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Department</label>
                <Input
                  value={regDept}
                  onChange={(e) => setRegDept(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Shift</label>
                <select
                  value={regShift}
                  onChange={(e) => setRegShift(e.target.value)}
                  className="w-full h-9 px-3 border border-border rounded-md text-xs bg-background"
                >
                  <option value="DAY">DAY</option>
                  <option value="NIGHT">NIGHT</option>
                  {shifts
                    .filter((s) => s.name !== "DAY" && s.name !== "NIGHT")
                    .map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-foreground mb-1.5">In (IST)</label>
                <Input
                  type="time"
                  value={regIn}
                  onChange={(e) => setRegIn(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Lunch Out</label>
                <Input
                  type="time"
                  value={regLunchOut}
                  onChange={(e) => setRegLunchOut(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Lunch In</label>
                <Input
                  type="time"
                  value={regLunchIn}
                  onChange={(e) => setRegLunchIn(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Out (IST)</label>
                <Input
                  type="time"
                  value={regOut}
                  onChange={(e) => setRegOut(e.target.value)}
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Status *</label>
                <select
                  value={regStatus}
                  onChange={(e) => setRegStatus(e.target.value as AttendanceRecord["status"])}
                  className="w-full h-9 px-3 border border-border rounded-md text-xs bg-background"
                >
                  <option value="PRESENT">Present</option>
                  <option value="ON_DUTY">On Duty</option>
                  <option value="LATE">Late</option>
                  <option value="HALF_DAY">Half Day</option>
                  <option value="WEEKLY_OFF">Weekly Off</option>
                  <option value="ABSENT">Absent</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1.5">Marking Code</label>
                <select
                  value={regAttCode}
                  onChange={(e) => setRegAttCode(e.target.value)}
                  className="w-full h-9 px-3 border border-border rounded-md text-xs bg-background"
                >
                  <option value="A">A (Day)</option>
                  <option value="B">B (Night)</option>
                  <option value="A-PM">A-PM (Day Override)</option>
                  <option value="B-PM">B-PM (Night Override)</option>
                  <option value="OD">OD (On Duty)</option>
                  <option value="PH">PH (Paid Holiday)</option>
                  <option value="ABIR">ABIR (Absent)</option>
                  <option value="ABNOR">ABNOR (Absent)</option>
                  <option value="LEAVE">LEAVE</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-foreground mb-1.5">Reason / Remark *</label>
              <Input
                value={regNote}
                onChange={(e) => setRegNote(e.target.value)}
                placeholder="e.g. Missed evening punch / Field visit"
                required
                className="h-9 text-xs"
              />
            </div>

            <DialogFooter className="pt-4 border-t border-slate-100 gap-2">
              <Button type="button" variant="outline" onClick={() => setRegOpen(false)} className="h-9 px-4 rounded-xl">
                Cancel
              </Button>
              <Button type="submit" disabled={regSaving} className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800">
                {regSaving ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import Modal */}
      <AttendanceImportModal
        open={isImportModalOpen}
        onOpenChange={setIsImportModalOpen}
        onImportComplete={() => {
          fetchAttendance();
          fetchPunches();
          fetchHeadcounts();
        }}
      />
    </HrPageShell>
  );
}
