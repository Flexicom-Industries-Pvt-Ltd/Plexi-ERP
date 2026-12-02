"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import {
  Server,
  Cpu,
  Database,
  Activity,
  Clock,
  AlertTriangle,
  Route,
  HardDrive,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Trash2,
  Search,
  CheckCircle2,
} from "lucide-react";
import type { NeonStorageTelemetry } from "@/lib/telemetry/neon-storage";

interface TelemetryData {
  timeline: {
    time: string;
    date: string;
    requests: number;
    avgLatency: number;
    errors: number;
  }[];
  slowestRoutes: {
    url: string;
    method: string;
    avgLatency: number;
    maxLatency: number;
    calls: number;
  }[];
  moduleActivity: {
    name: string;
    value: number;
  }[];
  systemHealth: {
    uptimeSeconds: number;
    memoryHeapUsedMB: number;
    memoryHeapTotalMB: number;
  };
  neonStorage?: NeonStorageTelemetry;
  canManageRetention?: boolean;
}

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#64748b"];

const MODULE_BADGE_STYLES: Record<string, string> = {
  "Audit & Logs": "bg-blue-50 text-blue-700 border-blue-200",
  "Security Gate": "bg-amber-50 text-amber-700 border-amber-200",
  "Tape Plant": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Loom & Roll Stock": "bg-purple-50 text-purple-700 border-purple-200",
  "Downstream Production": "bg-cyan-50 text-cyan-700 border-cyan-200",
  "Inventory & Masters": "bg-indigo-50 text-indigo-700 border-indigo-200",
  "System & Auth": "bg-slate-100 text-slate-700 border-slate-200",
};

function formatUptime(seconds: number) {
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
}

export function TelemetryTab() {
  const [data, setData] = useState<TelemetryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Storage drill-down filters
  const [tableSearch, setTableSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<"totalMB" | "dataMB" | "indexMB" | "rows">("totalMB");

  const fetchTelemetry = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    try {
      const url = forceRefresh ? "/api/telemetry?refresh=1" : "/api/telemetry";
      const res = await fetch(url, { cache: forceRefresh ? "no-store" : "default" });
      if (!res.ok) throw new Error("Failed to fetch telemetry data");
      const json = await res.json();
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchTelemetry(false);
  }, [fetchTelemetry]);

  const handlePruneExpired = async () => {
    setPruning(true);
    setPruneNotice(null);
    try {
      const res = await fetch("/api/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "PRUNE_EXPIRED_PHOTOS" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Cleanup failed");

      setData((prev) => (prev ? { ...prev, neonStorage: json.neonStorage } : prev));
      setPruneNotice(
        `Cleaned ${json.gatePruned} Gate upload(s) and ${json.productionPruned} Production photo(s) older than 3 days.`
      );
    } catch (err: any) {
      setPruneNotice(err.message || "Failed to prune expired photos");
    } finally {
      setPruning(false);
    }
  };

  const filteredTables = useMemo(() => {
    const tables = data?.neonStorage?.tables || [];
    const term = tableSearch.trim().toLowerCase();
    return tables
      .filter((t) => {
        if (moduleFilter !== "ALL" && t.module !== moduleFilter) return false;
        if (term && !t.tableName.toLowerCase().includes(term) && !t.module.toLowerCase().includes(term)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b[sortBy] - a[sortBy]);
  }, [data?.neonStorage?.tables, tableSearch, moduleFilter, sortBy]);

  const topTablesChartData = useMemo(() => {
    const tables = data?.neonStorage?.tables || [];
    return tables.slice(0, 10).map((t) => ({
      name: t.tableName.length > 22 ? `${t.tableName.slice(0, 20)}…` : t.tableName,
      fullName: t.tableName,
      dataMB: t.dataMB,
      indexMB: t.indexMB,
      totalMB: t.totalMB,
      rows: t.rows,
    }));
  }, [data?.neonStorage?.tables]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-slate-400">
        <Activity className="h-8 w-8 animate-pulse mb-4 text-blue-500" />
        <p>Loading deep system & Neon storage telemetry...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-4 bg-red-50 text-red-700 rounded-lg border border-red-200">
        <AlertTriangle className="h-5 w-5 mb-2" />
        <p>Error loading telemetry: {error}</p>
      </div>
    );
  }

  const storage = data.neonStorage;
  const usageColorClass =
    (storage?.usagePct || 0) >= 85
      ? "bg-rose-500"
      : (storage?.usagePct || 0) >= 65
      ? "bg-amber-500"
      : "bg-emerald-500";

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* ── Neon PostgreSQL Storage Visualization Header ── */}
      {storage && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 border border-slate-200 rounded-xl shadow-sm">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-200">
                <HardDrive className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-slate-800">Neon PostgreSQL Storage</h2>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                    {storage.databaseName}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Live heap/TOAST data, index allocation, uploaded media footprint & table breakdown • Updated{" "}
                  {new Date(storage.collectedAt).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {data.canManageRetention && (
                <button
                  type="button"
                  onClick={handlePruneExpired}
                  disabled={pruning}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 transition-colors cursor-pointer disabled:opacity-50"
                  title="Purge Security Gate & Production uploads older than 3 days"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    {pruning
                      ? "Pruning..."
                      : storage.mediaStorage.totalExpiredMB > 0
                      ? `Prune >3d Uploads (${storage.mediaStorage.totalExpiredMB} MB)`
                      : "Prune >3d Uploads"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => fetchTelemetry(true)}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {pruneNotice && (
            <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{pruneNotice}</span>
            </div>
          )}

          {/* ── 4 Neon Storage KPI Cards ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase">Total DB Used</span>
                <Database className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-extrabold text-slate-900 font-mono">
                  {storage.totalDatabaseMB.toFixed(2)} MB
                </span>
                <span className="text-xs text-slate-400">/ {storage.planQuotaMB} MB</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${usageColorClass}`}
                  style={{ width: `${Math.min(100, Math.max(2, storage.usagePct))}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500">{storage.usagePct}% of quota used</p>
            </div>

            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase">Data vs Indexes</span>
                <Layers className="h-4 w-4 text-blue-600" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 font-mono">
                {storage.totalTableDataMB.toFixed(2)} MB
              </p>
              <p className="text-xs text-slate-500">
                Heap/TOAST data • <span className="font-semibold text-indigo-600">{storage.totalIndexMB.toFixed(2)} MB</span> indexes
              </p>
              <p className="text-[11px] text-slate-400">Across {storage.tableCount} user tables</p>
            </div>

            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase">Total Live Rows</span>
                <Activity className="h-4 w-4 text-purple-600" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 font-mono">
                {storage.totalRows.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500">
                Dead tuples: <span className="font-mono font-semibold text-slate-700">{storage.totalDeadTuples.toLocaleString()}</span>
              </p>
              <p className="text-[11px] text-slate-400">Reclaimed automatically by Neon autovacuum</p>
            </div>

            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-sm space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase">Uploaded Media</span>
                <ImageIcon className="h-4 w-4 text-amber-600" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 font-mono">
                {storage.mediaStorage.totalMediaMB.toFixed(2)} MB
              </p>
              <p className="text-xs text-slate-500">
                Gate: {storage.mediaStorage.gateUploadsMB.toFixed(2)} MB ({storage.mediaStorage.gateUploadsCount}) • Prod:{" "}
                {storage.mediaStorage.productionPhotosMB.toFixed(2)} MB ({storage.mediaStorage.productionPhotosCount})
              </p>
              <p className="text-[11px] text-amber-700 font-medium">
                {storage.mediaStorage.totalExpiredMB > 0
                  ? `${storage.mediaStorage.totalExpiredMB.toFixed(2)} MB expired (>3 days)`
                  : "0 MB expired (>3 days)"}
              </p>
            </div>
          </div>

          {/* ── Storage Visualization Charts ── */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Storage by ERP Module */}
            <div className="bg-white p-5 border border-slate-200 rounded-xl shadow-sm lg:col-span-1">
              <h3 className="text-sm font-bold text-slate-700 mb-1">Storage by ERP Module</h3>
              <p className="text-[11px] text-slate-400 mb-3">Share of allocated table & index space (MB)</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={storage.byModule}
                      dataKey="totalMB"
                      nameKey="module"
                      cx="50%"
                      cy="45%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                    >
                      {storage.byModule.map((entry, idx) => (
                        <Cell key={entry.module} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any, _name: any, props: any) => [
                        `${Number(val).toFixed(2)} MB (${props?.payload?.pctOfDb ?? 0}%)`,
                        props?.payload?.module,
                      ]}
                      contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)" }}
                    />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Top 10 Tables Stacked Bar Chart */}
            <div className="bg-white p-5 border border-slate-200 rounded-xl shadow-sm lg:col-span-2">
              <h3 className="text-sm font-bold text-slate-700 mb-1">Top 10 Space-Consuming Tables (MB)</h3>
              <p className="text-[11px] text-slate-400 mb-3">Heap / TOAST data vs PostgreSQL indexes</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={topTablesChartData}
                    layout="vertical"
                    margin={{ top: 5, right: 20, left: 20, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: "#64748b" }} unit=" MB" />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={150}
                      tick={{ fontSize: 11, fill: "#334155" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(val: any, name: any) => [`${Number(val).toFixed(2)} MB`, name]}
                      labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName || ""}
                      contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)" }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="dataMB" name="Data / TOAST" stackId="size" fill="#3b82f6" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="indexMB" name="Indexes" stackId="size" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* ── Full Searchable Table-by-Table Drill-Down ── */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Detailed Table Storage Breakdown</h3>
                <p className="text-xs text-slate-400">
                  Showing {filteredTables.length} of {storage.tables.length} PostgreSQL tables
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter table..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-slate-400"
                  />
                </div>
                <select
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-slate-400"
                >
                  <option value="ALL">All Modules</option>
                  {storage.byModule.map((m) => (
                    <option key={m.module} value={m.module}>
                      {m.module} ({m.totalMB.toFixed(2)} MB)
                    </option>
                  ))}
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-slate-400"
                >
                  <option value="totalMB">Sort: Total MB</option>
                  <option value="dataMB">Sort: Data MB</option>
                  <option value="indexMB">Sort: Index MB</option>
                  <option value="rows">Sort: Live Rows</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold sticky top-0 z-10 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Table Name</th>
                    <th className="px-4 py-2.5">Module</th>
                    <th className="px-4 py-2.5 text-right">Rows</th>
                    <th className="px-4 py-2.5 text-right">Data / TOAST</th>
                    <th className="px-4 py-2.5 text-right">Indexes</th>
                    <th className="px-4 py-2.5 text-right">Total Size</th>
                    <th className="px-4 py-2.5 w-40">Share of DB</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTables.map((row) => (
                    <tr key={row.tableName} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{row.tableName}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                            MODULE_BADGE_STYLES[row.module] || "bg-slate-100 text-slate-700 border-slate-200"
                          }`}
                        >
                          {row.module}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {row.rows.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {row.dataMB.toFixed(2)} MB
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-indigo-600">
                        {row.indexMB.toFixed(2)} MB
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900">
                        {row.totalMB.toFixed(2)} MB
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-blue-500 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(2, row.pctOfDb))}%` }}
                            />
                          </div>
                          <span className="font-mono text-[11px] text-slate-500 w-10 text-right">
                            {row.pctOfDb.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── Hardware & General Stats ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-lg">
            <Server className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Server Uptime</p>
            <p className="text-xl font-bold text-slate-800">{formatUptime(data.systemHealth.uptimeSeconds)}</p>
          </div>
        </div>
        <div className="p-5 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-emerald-50 text-emerald-600 rounded-lg">
            <Cpu className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Heap Memory Used</p>
            <p className="text-xl font-bold text-slate-800">
              {data.systemHealth.memoryHeapUsedMB} MB{" "}
              <span className="text-sm font-normal text-slate-400">/ {data.systemHealth.memoryHeapTotalMB} MB</span>
            </p>
          </div>
        </div>
        <div className="p-5 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center gap-4">
          <div className="p-3 bg-purple-50 text-purple-600 rounded-lg">
            <Database className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase">Total Logged Errors (24h)</p>
            <p className="text-xl font-bold text-slate-800">
              {data.timeline.reduce((sum, t) => sum + t.errors, 0)}
            </p>
          </div>
        </div>
      </div>

      {/* ── API Traffic & Latency Charts ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white p-5 border border-slate-200 rounded-xl shadow-sm">
          <h3 className="text-sm font-bold text-slate-700 mb-4 flex items-center gap-2">
            <Activity className="h-4 w-4 text-blue-500" /> API Traffic (Last 24 Hours)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.timeline} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)" }}
                  cursor={{ fill: "#f1f5f9" }}
                />
                <Bar dataKey="requests" name="Total Requests" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="errors" name="Errors (4xx/5xx)" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-5 border border-slate-200 rounded-xl shadow-sm">
          <h3 className="text-sm font-bold text-slate-700 mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-500" /> Avg Response Latency (ms)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.timeline} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)" }}
                />
                <Line
                  type="monotone"
                  dataKey="avgLatency"
                  name="Avg Latency (ms)"
                  stroke="#10b981"
                  strokeWidth={3}
                  dot={{ r: 3, fill: "#10b981" }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ── API Activity & Slowest Routes ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white p-5 border border-slate-200 rounded-xl shadow-sm lg:col-span-1">
          <h3 className="text-sm font-bold text-slate-700 mb-4">Module Activity Distribution</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.moduleActivity}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {data.moduleActivity.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)" }} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: "12px" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm lg:col-span-2 overflow-hidden">
          <div className="p-5 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <Route className="h-4 w-4 text-amber-500" /> Slowest API Routes (Last 24h)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500 font-medium">
                <tr>
                  <th className="px-5 py-3">Method</th>
                  <th className="px-5 py-3">URL Route</th>
                  <th className="px-5 py-3">Avg Latency</th>
                  <th className="px-5 py-3">Max Latency</th>
                  <th className="px-5 py-3">Calls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.slowestRoutes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-400">
                      No performance data available
                    </td>
                  </tr>
                ) : (
                  data.slowestRoutes.map((route, i) => (
                    <tr key={i} className="hover:bg-slate-50 transition-colors">
                      <td className="px-5 py-3">
                        <span className="font-bold text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded">
                          {route.method}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-slate-700">{route.url}</td>
                      <td className="px-5 py-3">
                        <span
                          className={`font-mono ${
                            route.avgLatency > 1000
                              ? "text-red-600 font-bold"
                              : route.avgLatency > 500
                              ? "text-amber-600 font-bold"
                              : "text-emerald-600"
                          }`}
                        >
                          {route.avgLatency}ms
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-slate-500">{route.maxLatency}ms</td>
                      <td className="px-5 py-3 font-mono text-slate-500">{route.calls}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
