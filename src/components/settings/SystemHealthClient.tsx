"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Fingerprint,
  HardDrive,
  Mail,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { SettingsShellHeader } from "@/components/settings/SettingsShellHeader";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DesktopDownloadButton } from "@/components/desktop/DesktopDownloadButton";
import { unwrapApiData } from "@/lib/api-client-utils";
import type {
  MaintenanceAction,
  MaintenanceActionResult,
  SystemHealthSnapshot,
} from "@/services/system-health.service";

interface SystemHealthClientProps {
  initialData: SystemHealthSnapshot;
}

function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hrs = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function SystemHealthClient({ initialData }: SystemHealthClientProps) {
  const { canUpdate } = useModulePermissions("SETTINGS");
  const { canRead: hasUsersAccess } = useModulePermissions("USERS");
  const [data, setData] = useState<SystemHealthSnapshot>(initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [runningAction, setRunningAction] = useState<MaintenanceAction | null>(
    null
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/settings/system-health", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to refresh health telemetry");
      }
      const next = unwrapApiData<SystemHealthSnapshot>(json);
      if (next) setData(next);
    } catch (err: any) {
      toast.error(err?.message || "Failed to refresh system health");
    } finally {
      setRefreshing(false);
    }
  };

  const handleMaintenance = async (action: MaintenanceAction) => {
    if (!canUpdate) return;
    setRunningAction(action);
    try {
      const res = await fetch("/api/settings/system-health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Maintenance action failed");
      }
      const result = unwrapApiData<MaintenanceActionResult>(json);
      toast.success(result?.message || "Maintenance action completed");
      await handleRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Maintenance action failed");
    } finally {
      setRunningAction(null);
    }
  };

  const statusTone =
    data.overallStatus === "HEALTHY"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : data.overallStatus === "DEGRADED"
        ? "bg-amber-50 text-amber-700 border-amber-200"
        : "bg-rose-50 text-rose-700 border-rose-200";

  return (
    <div className="space-y-6">
      <SettingsShellHeader
        hasSettingsAccess={true}
        hasUsersAccess={hasUsersAccess}
      />

      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                System Health, Cron & Sync Monitor
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone}`}
              >
                {data.overallStatus === "HEALTHY" ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertTriangle className="h-3 w-3" />
                )}
                {data.overallStatus}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Snapshot captured {formatDateTime(data.generatedAt)} • Runtime{" "}
              {data.runtime.nodeVersion} ({data.runtime.environment})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DesktopDownloadButton variant="button" />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="h-8 gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh Telemetry
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4 border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Database Probe
            </span>
            <Database
              className={`h-4 w-4 ${
                data.database.status === "UP"
                  ? "text-emerald-600"
                  : "text-rose-600"
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {data.database.status}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {data.database.latencyMs} ms
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {data.storage
              ? `${data.storage.databaseSizeMB} MB • ${data.storage.totalRows.toLocaleString("en-IN")} rows`
              : "Neon PostgreSQL connection"}
          </p>
        </Card>

        <Card className="p-4 border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Cache & Runtime
            </span>
            <Cpu className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {data.cache.entries}
            </span>
            <span className="text-xs text-slate-500">
              / {data.cache.maxCapacity} keys
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Uptime {formatDuration(data.runtime.uptimeSeconds)} • Heap{" "}
            {data.runtime.heapUsedMb} MB
          </p>
        </Card>

        <Card className="p-4 border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Biometric Sync
            </span>
            <Fingerprint
              className={`h-4 w-4 ${
                data.biometrics.onlineDevices > 0
                  ? "text-indigo-600"
                  : "text-amber-600"
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {data.biometrics.onlineDevices}/{data.biometrics.totalDevices}
            </span>
            <span className="text-xs text-slate-500">online</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {data.biometrics.pendingCommands} queued •{" "}
            {data.biometrics.failedCommands24h} failed (24h)
          </p>
        </Card>

        <Card className="p-4 border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Alerts & Mail Relay
            </span>
            <ShieldAlert
              className={`h-4 w-4 ${
                data.errors24h > 0 ? "text-rose-600" : "text-emerald-600"
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {data.errors24h}
            </span>
            <span className="text-xs text-slate-500">errors (24h)</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 flex items-center gap-1 truncate">
            <Mail className="h-3 w-3 shrink-0" />
            {data.smtp.enabled
              ? `SMTP active (${data.smtp.host})`
              : data.smtp.configured
                ? "SMTP configured (disabled)"
                : "SMTP not configured"}
          </p>
        </Card>
      </div>

      {/* Maintenance Controls & Cron Jobs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7 border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Scheduled Cron Pipelines
              </h3>
              <p className="text-xs text-slate-500">
                Cron Bearer auth:{" "}
                <span
                  className={
                    data.cron.secretConfigured
                      ? "font-medium text-emerald-700"
                      : "font-medium text-amber-700"
                  }
                >
                  {data.cron.secretConfigured
                    ? "CRON_SECRET configured"
                    : "CRON_SECRET missing in env"}
                </span>
              </p>
            </div>
            {data.storage && (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                <HardDrive className="h-3 w-3" />
                Expired media: {data.storage.expiredMediaMB} MB (
                {data.storage.expiredMediaCount} files)
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {data.cron.schedules.map((cron) => (
              <div
                key={cron.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      {cron.name}
                    </span>
                    <code className="text-[11px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                      {cron.path}
                    </code>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {cron.schedule} • {cron.description}
                  </p>
                </div>

                {cron.actionKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canUpdate || runningAction !== null}
                    onClick={() => void handleMaintenance(cron.actionKey!)}
                    className="h-7 px-2.5 text-xs cursor-pointer"
                  >
                    {runningAction === cron.actionKey ? "Running..." : "Run Now"}
                  </Button>
                )}
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              Flush in-memory RBAC/dashboard/master-data cache containers
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canUpdate || runningAction !== null}
              onClick={() => void handleMaintenance("CLEAR_CACHE")}
              className="h-8 gap-1.5 text-xs cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {runningAction === "CLEAR_CACHE"
                ? "Clearing..."
                : "Flush Server Cache"}
            </Button>
          </div>
        </Card>

        {/* Biometric Terminals */}
        <Card className="lg:col-span-5 border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Biometric Terminals
              </h3>
              <p className="text-xs text-slate-500">
                Active TimeWatch devices and sync heartbeats
              </p>
            </div>
            <Link
              href="/dashboard/hr"
              className="text-xs font-medium text-primary hover:underline"
            >
              Open HR
            </Link>
          </div>

          {data.biometrics.devices.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No active biometric devices registered.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.biometrics.devices.map((dev) => {
                const online = dev.status?.toUpperCase() === "ONLINE";
                return (
                  <div
                    key={dev.id}
                    className="py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            online ? "bg-emerald-500" : "bg-slate-300"
                          }`}
                        />
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {dev.name}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">
                          {dev.serialNumber}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {dev.location || "Plant"} • {dev.userCount} users • Last
                        log: {formatDateTime(dev.lastLogAt)}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                        online
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-100 text-slate-600 border-slate-200"
                      }`}
                    >
                      {dev.status}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Background Jobs & Recent Errors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-6 border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Background Export Jobs
              </h3>
              <p className="text-xs text-slate-500">
                {data.jobs.summary.completed24h} completed •{" "}
                {data.jobs.summary.pending + data.jobs.summary.processing} active
                • {data.jobs.summary.failed24h} failed (24h)
              </p>
            </div>
            <Clock className="h-4 w-4 text-slate-400" />
          </div>

          {data.jobs.recent.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No recent background jobs recorded.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500 border-b border-slate-100">
                    <th className="py-1.5 font-medium">Job Type</th>
                    <th className="py-1.5 font-medium">Status</th>
                    <th className="py-1.5 font-medium text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.jobs.recent.map((job) => (
                    <tr key={job.id}>
                      <td className="py-2 font-medium text-slate-800">
                        {job.type}
                        {job.error && (
                          <p className="text-[11px] font-normal text-rose-600 truncate max-w-[240px]">
                            {job.error}
                          </p>
                        )}
                      </td>
                      <td className="py-2">
                        <span
                          className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            job.status === "COMPLETED"
                              ? "bg-emerald-50 text-emerald-700"
                              : job.status === "FAILED"
                                ? "bg-rose-50 text-rose-700"
                                : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {job.status} ({job.progress}%)
                        </span>
                      </td>
                      <td className="py-2 text-right text-slate-500">
                        {formatDateTime(job.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Recent Errors & Security Events
              </h3>
              <p className="text-xs text-slate-500">
                Latest ERROR, CRITICAL, and SECURITY audit events
              </p>
            </div>
            <Link
              href="/dashboard/settings/logs"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <Activity className="h-3.5 w-3.5" />
              Full Logs
            </Link>
          </div>

          {data.recentErrors.length === 0 ? (
            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg py-5 px-3 text-center">
              Zero error or security alert events logged recently.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentErrors.map((err) => (
                <div
                  key={err.id}
                  className="py-2 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          err.severity === "SECURITY" ||
                          err.severity === "CRITICAL"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {err.severity}
                      </span>
                      <span className="font-semibold text-slate-800 truncate">
                        {err.module}: {err.action}
                      </span>
                    </div>
                    {err.url && (
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {err.statusCode ? `HTTP ${err.statusCode} • ` : ""}
                        {err.url}
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {formatDateTime(err.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
