"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Lock,
  Monitor,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlock,
  Wifi,
  X,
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

interface RegisteredDeviceRow {
  id: string;
  deviceToken: string;
  name: string;
  deviceClass: "PC" | "TABLET" | "PHONE";
  runtime: "ELECTRON" | "ANDROID_APK" | "PWA" | "BROWSER";
  platform: string | null;
  browserOrApp: string | null;
  screenInfo: string | null;
  appVersion: string | null;
  accessStatus: "APPROVED" | "PENDING" | "BLOCKED";
  kioskLocked: boolean;
  lastUserId: string | null;
  lastUserEmail: string | null;
  lastUserName: string | null;
  lastUserRole: string | null;
  lastIp: string | null;
  lastSeenAt: string;
  approvedBy: string | null;
  notes: string | null;
}

interface DeviceGovernanceConfig {
  requireApprovalForPhones: boolean;
  requireApprovalForTablets: boolean;
  requireApprovalForPcs: boolean;
  requireAndroidApk: boolean;
  emergencyUnlockPin: string;
  updatedBy: string | null;
}

const CLASS_TABS = [
  { key: "ALL", label: "All Devices" },
  { key: "PC", label: "PCs / Laptops" },
  { key: "TABLET", label: "Floor Tablets" },
  { key: "PHONE", label: "Phones" },
] as const;

function formatRelativeTime(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return "Online now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function DeviceGovernanceClient() {
  const [devices, setDevices] = useState<RegisteredDeviceRow[]>([]);
  const [config, setConfig] = useState<DeviceGovernanceConfig>({
    requireApprovalForPhones: true,
    requireApprovalForTablets: false,
    requireApprovalForPcs: false,
    requireAndroidApk: false,
    emergencyUnlockPin: "1611",
    updatedBy: null,
  });
  const [stats, setStats] = useState({
    total: 0,
    online: 0,
    pending: 0,
    blocked: 0,
    locked: 0,
    pcCount: 0,
    tabletCount: 0,
    phoneCount: 0,
  });

  const [classFilter, setClassFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Rename / Notes modal
  const [editDevice, setEditDevice] = useState<RegisteredDeviceRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingDevice, setSavingDevice] = useState(false);

  // Policy modal
  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<DeviceGovernanceConfig>(config);

  // Tablet Provisioning QR modal
  const [qrOpen, setQrOpen] = useState(false);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrData, setQrData] = useState<{
    qrDataUrl: string;
    packageChecksum: string;
    apkSizeBytes: number | null;
    apkUpdatedAt: string | null;
    adbCommand: string;
    downloadUrl: string;
  } | null>(null);

  const loadProvisioningQr = useCallback(async () => {
    setQrLoading(true);
    try {
      const res = await fetch("/api/devices/provisioning-qr");
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to load setup QR");
      }
      setQrData(json.data ?? json);
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate QR");
    } finally {
      setQrLoading(false);
    }
  }, []);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      const url = new URL("/api/devices", window.location.origin);
      if (classFilter !== "ALL") url.searchParams.set("deviceClass", classFilter);
      if (statusFilter !== "ALL") url.searchParams.set("accessStatus", statusFilter);
      if (search.trim()) url.searchParams.set("search", search.trim());

      const res = await fetch(url.toString());
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to load devices");
      }
      const d = json.data ?? json;
      setDevices(d.devices || []);
      if (d.config) {
        setConfig(d.config);
        setPolicyDraft(d.config);
      }
      if (d.stats) setStats(d.stats);
    } catch (err: any) {
      toast.error(err?.message || "Failed to load devices");
    } finally {
      setLoading(false);
    }
  }, [classFilter, statusFilter, search]);

  useEffect(() => {
    void loadDevices();
    const id = setInterval(() => void loadDevices(), 20000);
    return () => clearInterval(id);
  }, [loadDevices]);

  const patchDevice = async (
    row: RegisteredDeviceRow,
    patch: {
      accessStatus?: "APPROVED" | "PENDING" | "BLOCKED";
      kioskLocked?: boolean;
      name?: string;
      notes?: string | null;
    }
  ) => {
    const res = await fetch("/api/devices", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, ...patch }),
    });
    const json = await res.json();
    if (!res.ok || json?.error) {
      throw new Error(json?.error?.message || json?.error || "Update failed");
    }
    await loadDevices();
  };

  const handleToggleLock = async (row: RegisteredDeviceRow) => {
    try {
      const nextLock = !row.kioskLocked;
      await patchDevice(row, { kioskLocked: nextLock });
      toast.success(
        nextLock
          ? `Kiosk Lock enabled on ${row.name}`
          : `Kiosk Lock released on ${row.name}`
      );
    } catch (err: any) {
      toast.error(err?.message || "Failed to update lock");
    }
  };

  const handleSetStatus = async (
    row: RegisteredDeviceRow,
    accessStatus: "APPROVED" | "BLOCKED"
  ) => {
    try {
      await patchDevice(row, { accessStatus });
      toast.success(`${row.name} → ${accessStatus}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update status");
    }
  };

  const handleDeleteDevice = async (row: RegisteredDeviceRow) => {
    try {
      const res = await fetch(`/api/devices?id=${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Delete failed");
      }
      toast.success(`Removed ${row.name}`);
      await loadDevices();
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete");
    }
  };

  const handleSaveDeviceMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDevice || !editName.trim()) return;
    setSavingDevice(true);
    try {
      await patchDevice(editDevice, {
        name: editName.trim(),
        notes: editNotes.trim() || null,
      });
      toast.success("Device details updated");
      setEditDevice(null);
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    } finally {
      setSavingDevice(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      const res = await fetch("/api/devices", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "config",
          requireApprovalForPhones: policyDraft.requireApprovalForPhones,
          requireApprovalForTablets: policyDraft.requireApprovalForTablets,
          requireApprovalForPcs: policyDraft.requireApprovalForPcs,
          requireAndroidApk: policyDraft.requireAndroidApk,
          emergencyUnlockPin: policyDraft.emergencyUnlockPin.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Failed to update policy");
      }
      toast.success("Global device governance policy updated");
      setPolicyOpen(false);
      await loadDevices();
    } catch (err: any) {
      toast.error(err?.message || "Policy update failed");
    } finally {
      setSavingPolicy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sleek Hero Header */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)] px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-sky-50 border border-sky-200/70 text-sky-600 flex items-center justify-center shrink-0">
            <Cpu className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
              Unified Endpoint Governance
            </span>
            <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                Device Control &amp; Kiosk Lock
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {stats.online} online
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            size="sm"
            onClick={() => {
              setQrOpen(true);
              void loadProvisioningQr();
            }}
            className="h-8 rounded-xl text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-xs"
          >
            <QrCode className="h-3.5 w-3.5 mr-1.5 text-sky-400" />
            Setup Floor Tablet (QR)
          </Button>
          <a
            href="/api/mobile/download"
            download="Plexi-ERP.apk"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Download className="h-3.5 w-3.5 text-sky-600" />
            <span>Tablet APK</span>
          </a>
          <a
            href="/api/desktop/download"
            download="Plexi-ERP-Setup.exe"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Download className="h-3.5 w-3.5 text-indigo-600" />
            <span>Windows EXE</span>
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPolicyDraft(config);
              setPolicyOpen(true);
            }}
            className="h-8 rounded-xl text-xs border-slate-200/80 bg-white hover:bg-slate-50"
          >
            <Shield className="h-3.5 w-3.5 mr-1.5 text-slate-700" />
            Policies &amp; PIN
          </Button>
        </div>
      </div>

      {/* Bento KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>PCs / Laptops</span>
            <Monitor className="h-3.5 w-3.5 text-indigo-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.pcCount}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>Floor Tablets</span>
            <Tablet className="h-3.5 w-3.5 text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-sky-700">
            {stats.tabletCount}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>Phones</span>
            <Smartphone className="h-3.5 w-3.5 text-violet-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.phoneCount}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>Pending Appr.</span>
            <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {stats.pending}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>Kiosk Locked</span>
            <Lock className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.locked}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">
            <span>Blocked</span>
            <Wifi className="h-3.5 w-3.5 text-rose-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-700">
            {stats.blocked}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-0.5 rounded-xl bg-slate-100/90 border border-slate-200/70 p-1 overflow-x-auto">
          {CLASS_TABS.map((t) => {
            const active = classFilter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setClassFilter(t.key)}
                className={`whitespace-nowrap px-3 py-1 rounded-lg text-xs transition-all cursor-pointer ${
                  active
                    ? "bg-white text-slate-900 font-semibold shadow-2xs ring-1 ring-slate-200/80"
                    : "text-slate-600 font-medium hover:text-slate-900"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 rounded-xl border border-slate-200/80 bg-white text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending Approval</option>
            <option value="APPROVED">Approved</option>
            <option value="BLOCKED">Blocked</option>
          </select>

          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search device, user, IP..."
              className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200/80 bg-slate-50/80 text-xs focus:outline-none focus:bg-white focus:border-sky-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <Button
            variant="outline"
            size="icon"
            onClick={() => loadDevices()}
            className="h-9 w-9 rounded-xl border-slate-200/80"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Devices Register Table */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.03)] overflow-hidden">
        {loading && devices.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            Loading registered endpoints...
          </div>
        ) : devices.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No registered devices yet. Any PC, Tablet, or Phone that signs in appears here automatically.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-separate border-spacing-0">
              <thead className="bg-slate-50/90 text-[10.5px] uppercase tracking-[0.08em] text-slate-500">
                <tr>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">
                    Device &amp; Type
                  </th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">
                    Runtime &amp; Specs
                  </th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">
                    Active User / IP
                  </th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">
                    ERP Access
                  </th>
                  <th className="px-4 py-3 border-b border-slate-200/80 font-semibold">
                    Full-Device Kiosk Lock
                  </th>
                  <th className="px-4 py-3 border-b border-slate-200/80 text-right font-semibold">
                    Controls
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {devices.map((d) => {
                  const Icon =
                    d.deviceClass === "TABLET"
                      ? Tablet
                      : d.deviceClass === "PHONE"
                      ? Smartphone
                      : Monitor;
                  const isOnline =
                    Date.now() - new Date(d.lastSeenAt).getTime() < 2 * 60 * 1000;
                  return (
                    <tr key={d.id} className="hover:bg-sky-50/35 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div
                            className={`h-9 w-9 rounded-xl border flex items-center justify-center shrink-0 ${
                              d.deviceClass === "TABLET"
                                ? "bg-sky-50 border-sky-200/80 text-sky-700"
                                : d.deviceClass === "PHONE"
                                ? "bg-violet-50 border-violet-200/80 text-violet-700"
                                : "bg-indigo-50 border-indigo-200/80 text-indigo-700"
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{d.name}</span>
                              <span className="rounded-md bg-slate-100 border border-slate-200 px-1.5 py-0 text-[10px] font-mono font-bold text-slate-600">
                                {d.deviceClass}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-400 mt-0.5 flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isOnline ? "bg-emerald-500" : "bg-slate-300"
                                }`}
                              />
                              <span>{formatRelativeTime(d.lastSeenAt)}</span>
                              <span>• #{d.id.slice(-6).toUpperCase()}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 text-[11px]">
                        <div className="font-medium text-slate-800">
                          {d.runtime.replace("_", " ")}
                          {d.platform ? ` • ${d.platform}` : ""}
                        </div>
                        <div className="text-slate-400 font-mono text-[10px] mt-0.5">
                          {d.browserOrApp || "—"}
                          {d.screenInfo ? ` • ${d.screenInfo}` : ""}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-[11px]">
                        <div className="font-semibold text-slate-900">
                          {d.lastUserName || d.lastUserEmail || "—"}
                        </div>
                        <div className="text-slate-400 font-mono text-[10.5px] mt-0.5">
                          {d.lastUserRole || "USER"} • {d.lastIp || "Unknown IP"}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                            d.accessStatus === "APPROVED"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                              : d.accessStatus === "PENDING"
                              ? "bg-amber-50 text-amber-800 border-amber-200/80"
                              : "bg-rose-50 text-rose-700 border-rose-200/80"
                          }`}
                        >
                          {d.accessStatus}
                        </span>
                      </td>

                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleToggleLock(d)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                            d.kioskLocked
                              ? "bg-slate-900 text-white border-slate-900 hover:bg-slate-800 shadow-2xs"
                              : "bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50"
                          }`}
                        >
                          {d.kioskLocked ? (
                            <>
                              <Lock className="h-3.5 w-3.5 text-sky-400" />
                              <span>Locked (ERP Only)</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="h-3.5 w-3.5 text-slate-400" />
                              <span>Lock Device</span>
                            </>
                          )}
                        </button>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {d.accessStatus !== "APPROVED" && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleSetStatus(d, "APPROVED")}
                              className="h-7 rounded-lg text-[11px] px-2.5 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            >
                              <CheckCircle2 className="h-3 w-3 mr-1" />
                              Approve
                            </Button>
                          )}
                          {d.accessStatus !== "BLOCKED" && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleSetStatus(d, "BLOCKED")}
                              className="h-7 rounded-lg text-[11px] px-2.5 border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            >
                              Block
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Rename Device"
                            onClick={() => {
                              setEditDevice(d);
                              setEditName(d.name);
                              setEditNotes(d.notes || "");
                            }}
                            className="h-7 w-7 rounded-lg text-slate-400 hover:text-slate-900"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Remove Device"
                            onClick={() => handleDeleteDevice(d)}
                            className="h-7 w-7 rounded-lg text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rename Modal */}
      <Dialog open={Boolean(editDevice)} onOpenChange={(v) => !v && setEditDevice(null)}>
        <DialogContent className="sm:max-w-md w-[94vw] p-6 rounded-2xl">
          <DialogHeader className="pb-2 border-b border-slate-100">
            <DialogTitle className="text-base font-bold">Rename Device</DialogTitle>
            <DialogDescription className="text-xs">
              Assign a recognizable factory floor or staff label.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveDeviceMeta} className="space-y-4 pt-2 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Device Name *</label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                placeholder="e.g. Loom Floor Tablet #02"
                className="h-9 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">Notes</label>
              <Input
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Location or custodian note"
                className="h-9 rounded-xl"
              />
            </div>
            <DialogFooter className="gap-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditDevice(null)}
                className="h-9 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingDevice}
                className="h-9 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {savingDevice ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Global Governance Policy Modal */}
      <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
        <DialogContent className="sm:max-w-lg w-[95vw] p-6 rounded-2xl">
          <DialogHeader className="pb-2 border-b border-slate-100">
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-sky-600" />
              Global Device Governance Policy
            </DialogTitle>
            <DialogDescription className="text-xs">
              Control default approval queues, official APK enforcement, and emergency Kiosk unlock PIN.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveConfig} className="space-y-4 pt-2 text-xs">
            <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 p-4">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.requireApprovalForPhones}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireApprovalForPhones: e.target.checked })
                  }
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-slate-900 block">Require Superadmin Approval for Phones</strong>
                  <span className="text-slate-500">
                    Blocks unauthorized staff phones at login until you click Approve here.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={policyDraft.requireApprovalForTablets}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireApprovalForTablets: e.target.checked })
                  }
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-slate-900 block">Require Superadmin Approval for Tablets</strong>
                  <span className="text-slate-500">
                    Hold new unknown tablets until approved.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={policyDraft.requireApprovalForPcs}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireApprovalForPcs: e.target.checked })
                  }
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-slate-900 block">Require Superadmin Approval for PCs</strong>
                  <span className="text-slate-500">
                    Hold unrecognized laptops/desktops until approved.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer pt-1 border-t border-slate-200/70">
                <input
                  type="checkbox"
                  checked={policyDraft.requireAndroidApk}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireAndroidApk: e.target.checked })
                  }
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-slate-900 block">Require Official Plexi-ERP.apk on Android</strong>
                  <span className="text-slate-500">
                    Blocks Android Chrome browser sessions so floor tablets &amp; phones must open inside the Kiosk APK.
                  </span>
                </span>
              </label>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">
                Emergency Admin Kiosk Unlock PIN (4–8 digits)
              </label>
              <Input
                value={policyDraft.emergencyUnlockPin}
                onChange={(e) =>
                  setPolicyDraft({ ...policyDraft, emergencyUnlockPin: e.target.value })
                }
                placeholder="1611"
                required
                className="h-9 rounded-xl font-mono tracking-widest max-w-[180px]"
              />
            </div>

            <DialogFooter className="gap-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPolicyOpen(false)}
                className="h-9 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingPolicy}
                className="h-9 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {savingPolicy ? "Saving..." : "Save Policy"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Zero-Step Floor Tablet Provisioning QR Modal */}
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="sm:max-w-2xl w-[95vw] max-h-[90vh] overflow-y-auto p-6 rounded-2xl">
          <DialogHeader className="pb-3 border-b border-slate-100">
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <QrCode className="h-4 w-4 text-sky-600" />
              Setup Floor Tablet or Dedicated Phone (ERP-Only Lock)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Eliminates Play Protect blocks, Accessibility prompts, and reboot escapes.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 text-xs">
            {/* Left: QR Image */}
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-2.5">
              {qrLoading ? (
                <div className="h-60 w-60 flex items-center justify-center text-slate-400">
                  <RefreshCw className="h-6 w-6 animate-spin" />
                </div>
              ) : qrData?.qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrData.qrDataUrl}
                  alt="Android Device Owner Provisioning QR"
                  className="h-60 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-2xs"
                />
              ) : (
                <div className="h-60 w-60 flex items-center justify-center text-rose-500 text-center px-4">
                  Could not load QR. Click Refresh below.
                </div>
              )}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => loadProvisioningQr()}
                  className="h-7 rounded-lg text-[11px]"
                >
                  <RefreshCw className={`h-3 w-3 mr-1 ${qrLoading ? "animate-spin" : ""}`} />
                  Refresh QR
                </Button>
                {qrData?.apkSizeBytes && (
                  <span className="font-mono text-[10px] text-slate-400">
                    APK {(qrData.apkSizeBytes / 1024 / 1024).toFixed(2)} MB
                  </span>
                )}
              </div>
            </div>

            {/* Right: 2-Step Plain Instructions */}
            <div className="space-y-4">
              <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 p-3.5 space-y-2">
                <h4 className="font-bold text-slate-900 text-xs">
                  New or Reset Tablet (2 Steps • No PC Needed)
                </h4>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-700 leading-relaxed">
                  <li>
                    Turn on the new <em>(or factory-reset)</em> tablet → tap an empty spot on the{" "}
                    <strong>Welcome</strong> screen <strong>6 times</strong>.
                  </li>
                  <li>
                    Connect to Wi-Fi and <strong>scan this QR code</strong>. Android automatically downloads Plexi ERP and locks the device.
                  </li>
                </ol>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-2">
                <h4 className="font-bold text-slate-900 text-xs">
                  Already-Running Tablet / Phone (Keep Data • 1 USB Command)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Install Tablet APK, remove personal Google accounts once, enable USB Debugging, and run:
                </p>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 rounded-lg bg-slate-900 text-slate-100 px-2.5 py-2 font-mono text-[10px] break-all">
                    {qrData?.adbCommand || "adb shell dpm set-device-owner com.flexicom.plexierp/.KioskAdminReceiver"}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => {
                      const cmd =
                        qrData?.adbCommand ||
                        "adb shell dpm set-device-owner com.flexicom.plexierp/.KioskAdminReceiver";
                      navigator.clipboard?.writeText(cmd);
                      toast.success("Copied ADB command");
                    }}
                    className="h-8 w-8 rounded-lg shrink-0"
                    title="Copy command"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-3 border-t border-slate-100">
            <Button
              type="button"
              onClick={() => setQrOpen(false)}
              className="h-9 px-5 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
