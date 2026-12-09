"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  UserPlus,
  Trash2,
  Pencil,
  Clock,
  DownloadCloud,
  RefreshCw,
  RotateCcw,
  Image as ImageIcon,
  Terminal,
  Search,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

export interface BiometricDeviceSummary {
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

interface TerminalUserRow {
  id: string;
  userId: string;
  name: string;
  deviceSerial: string;
  cardNumber?: string | null;
  accessFrom?: string | null;
  accessTo?: string | null;
  hasFaceTemplate: boolean;
  photoDataUrl?: string | null;
  isDeleted: boolean;
  syncStatus: string;
  lastError?: string | null;
  lastSyncedAt: string;
}

interface BiometricCommandRow {
  id: string;
  commandType: string;
  deviceSerial?: string | null;
  targetUserId?: string | null;
  payload: unknown;
  status: string;
  requestedByName?: string | null;
  responseMessage?: string | null;
  resultPayload?: unknown;
  attempts: number;
  executedAt?: string | null;
  createdAt: string;
}

export function BiometricTerminalControl({
  devices,
}: {
  devices: BiometricDeviceSummary[];
}) {
  const [users, setUsers] = useState<TerminalUserRow[]>([]);
  const [commands, setCommands] = useState<BiometricCommandRow[]>([]);
  const [search, setSearch] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("ALL");
  const [showDeleted, setShowDeleted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Add / Edit User modal state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [formUserId, setFormUserId] = useState("");
  const [formName, setFormName] = useState("");
  const [formCard, setFormCard] = useState("");
  const [formAccessFrom, setFormAccessFrom] = useState("");
  const [formAccessTo, setFormAccessTo] = useState("");
  const [formDeviceIds, setFormDeviceIds] = useState<string[]>([]);
  const [isEditMode, setIsEditMode] = useState(false);

  // Pull Logs modal state
  const [pullModalOpen, setPullModalOpen] = useState(false);
  const [pullFromDate, setPullFromDate] = useState(() => {
    const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return `${d.toISOString().slice(0, 10)} 00:00`;
  });
  const [pullToDate, setPullToDate] = useState(() => {
    return `${new Date().toISOString().slice(0, 10)} 23:59`;
  });
  const [pullDeviceIds, setPullDeviceIds] = useState<string[]>([]);

  // Image preview modal state & live command watcher
  const [previewPhoto, setPreviewPhoto] = useState<{
    userId: string;
    name: string;
    url: string;
  } | null>(null);
  const watchedCmdIdsRef = useRef<Set<string>>(new Set());
  const watchedPhotoMetaRef = useRef<Record<string, { userId: string; name: string }>>({});

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      try {
        const userUrl = new URL("/api/hr/biometric-users", window.location.origin);
        if (search.trim()) userUrl.searchParams.set("q", search.trim());
        if (deviceFilter !== "ALL") userUrl.searchParams.set("deviceSerial", deviceFilter);
        if (showDeleted) userUrl.searchParams.set("includeDeleted", "true");

        const [uRes, cRes] = await Promise.all([
          fetch(userUrl.toString()),
          fetch("/api/hr/biometric-commands?limit=40"),
        ]);
        const uJson = await uRes.json();
        const cJson = await cRes.json();
        if (uRes.ok) {
          const payload = uJson?.data ?? uJson;
          setUsers(payload?.users || []);
        }
        if (cRes.ok) {
          const payload = cJson?.data ?? cJson;
          const nextCommands: BiometricCommandRow[] = payload?.commands || [];
          setCommands(nextCommands);

          for (const cmd of nextCommands) {
            if (!watchedCmdIdsRef.current.has(cmd.id)) continue;
            if (cmd.status !== "COMPLETED" && cmd.status !== "FAILED") continue;

            watchedCmdIdsRef.current.delete(cmd.id);
            const photoMeta = watchedPhotoMetaRef.current[cmd.id];
            delete watchedPhotoMetaRef.current[cmd.id];

            if (cmd.status === "COMPLETED") {
              toast.success(
                cmd.responseMessage
                  ? `${cmd.commandType}: ${cmd.responseMessage}`
                  : `${cmd.commandType} completed`
              );
              const imgUrl = (cmd.resultPayload as { imageDataUrl?: unknown } | null)
                ?.imageDataUrl;
              if (
                cmd.commandType === "GET_USER_IMAGE" &&
                typeof imgUrl === "string" &&
                imgUrl.startsWith("data:image/")
              ) {
                setPreviewPhoto({
                  userId: photoMeta?.userId || cmd.targetUserId || "",
                  name: photoMeta?.name || cmd.targetUserId || "Terminal User",
                  url: imgUrl,
                });
              }
            } else {
              toast.error(
                `${cmd.commandType} failed: ${cmd.responseMessage || "Unknown error"}`
              );
            }
          }
        }
      } catch {
        if (!silent) toast.error("Failed to load biometric users and command queue");
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [search, deviceFilter, showDeleted]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Fast 2.5s poll while any command is waiting on ANKUR; relaxed 20s idle poll otherwise
  useEffect(() => {
    const hasPending = commands.some(
      (c) => c.status === "PENDING" || c.status === "PROCESSING"
    );
    const interval = setInterval(() => {
      loadData(true);
    }, hasPending ? 2500 : 20000);
    return () => clearInterval(interval);
  }, [commands, loadData]);

  const queueCommand = async (
    payload: Record<string, unknown>,
    successMsg: string,
    photoMeta?: { userId: string; name: string }
  ) => {
    setSubmitting(true);
    try {
      const res = await fetch("/api/hr/biometric-commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success === false || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Command request failed");
      }
      const data = json?.data ?? json;
      const queuedList: Array<{ id?: string; commandType?: string }> = Array.isArray(
        data?.commands
      )
        ? data.commands
        : [];
      for (const qc of queuedList) {
        if (!qc?.id) continue;
        watchedCmdIdsRef.current.add(qc.id);
        if (photoMeta && qc.commandType === "GET_USER_IMAGE") {
          watchedPhotoMetaRef.current[qc.id] = photoMeta;
        }
      }
      toast.success(data?.message || successMsg);
      await loadData(true);
      return true;
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to queue command");
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryCommand = async (cmd: BiometricCommandRow) => {
    const p = (cmd.payload && typeof cmd.payload === "object" ? cmd.payload : {}) as Record<
      string,
      unknown
    >;
    let retryBody: Record<string, unknown> | null = null;
    switch (cmd.commandType) {
      case "GET_USER_IMAGE":
        retryBody = {
          commandType: "GET_USER_IMAGE",
          deviceId: String(p.DeviceID || cmd.deviceSerial || ""),
          userId: String(p.UserID || cmd.targetUserId || ""),
        };
        break;
      case "ADD_USER":
        retryBody = {
          commandType: "ADD_USER",
          userId: String(p.UserID || cmd.targetUserId || ""),
          name: String(p.Name || cmd.targetUserId || ""),
          deviceIds: [String(p.DeviceID || cmd.deviceSerial || "")].filter(Boolean),
          ...(p.Card ? { card: String(p.Card) } : {}),
          ...(p.AccesstimeFrom ? { accesstimeFrom: String(p.AccesstimeFrom) } : {}),
          ...(p.AccesstimeTo ? { accesstimeTo: String(p.AccesstimeTo) } : {}),
        };
        break;
      case "DELETE_USER":
        retryBody = {
          commandType: "DELETE_USER",
          userId: String(p.UserID || cmd.targetUserId || ""),
          deviceIds: [String(p.DeviceID || cmd.deviceSerial || "")].filter(Boolean),
        };
        break;
      case "SYNC_TIME":
        retryBody = {
          commandType: "SYNC_TIME",
          deviceList: Array.isArray(p.DeviceList) ? p.DeviceList : [],
        };
        break;
      case "PULL_LOGS":
        retryBody = {
          commandType: "PULL_LOGS",
          deviceList: Array.isArray(p.DeviceList) ? p.DeviceList : [],
          fromDate: String(p.FromDate || ""),
          toDate: String(p.ToDate || ""),
        };
        break;
      case "GET_USER_DETAILS":
        retryBody = {
          commandType: "GET_USER_DETAILS",
          ...(p.UserID ? { userId: String(p.UserID) } : {}),
          ...(p.DeviceID ? { deviceId: String(p.DeviceID) } : {}),
        };
        break;
      case "GET_COMMANDS":
        retryBody = {
          commandType: "GET_COMMANDS",
          executed: p.Executed === "True" ? "True" : "False",
          ...(p.TransferToDevice ? { transferToDevice: String(p.TransferToDevice) } : {}),
        };
        break;
    }
    if (!retryBody) {
      toast.error(`Cannot retry unsupported command ${cmd.commandType}`);
      return;
    }
    const matchedUser = users.find(
      (u) => u.userId === cmd.targetUserId && u.deviceSerial === cmd.deviceSerial
    );
    await queueCommand(
      retryBody,
      `Re-queued ${cmd.commandType}`,
      cmd.commandType === "GET_USER_IMAGE"
        ? {
            userId: String(cmd.targetUserId || ""),
            name: matchedUser?.name || String(cmd.targetUserId || ""),
          }
        : undefined
    );
  };

  const openAddModal = () => {
    setIsEditMode(false);
    setFormUserId("");
    setFormName("");
    setFormCard("");
    setFormAccessFrom("");
    setFormAccessTo("");
    setFormDeviceIds(devices.map((d) => d.serialNumber));
    setUserModalOpen(true);
  };

  const openEditModal = (u: TerminalUserRow) => {
    setIsEditMode(true);
    setFormUserId(u.userId);
    setFormName(u.name);
    setFormCard(u.cardNumber || "");
    setFormAccessFrom(u.accessFrom || "");
    setFormAccessTo(u.accessTo || "");
    setFormDeviceIds([u.deviceSerial]);
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formUserId.trim() || !formName.trim() || formDeviceIds.length === 0) {
      toast.error("UserID, Name, and at least one device are required.");
      return;
    }
    const ok = await queueCommand(
      {
        commandType: "ADD_USER",
        userId: formUserId.trim(),
        name: formName.trim(),
        deviceIds: formDeviceIds,
        ...(formCard.trim() ? { card: formCard.trim() } : {}),
        ...(formAccessFrom.trim() ? { accesstimeFrom: formAccessFrom.trim() } : {}),
        ...(formAccessTo.trim() ? { accesstimeTo: formAccessTo.trim() } : {}),
      },
      `Queued ${isEditMode ? "user update" : "user enrollment"} for ${formDeviceIds.length} device(s).`
    );
    if (ok) setUserModalOpen(false);
  };

  const handleDeleteUser = async (u: TerminalUserRow) => {
    const confirmed = window.confirm(
      `Remove user "${u.name}" (${u.userId}) from terminal ${u.deviceSerial}?`
    );
    if (!confirmed) return;

    await queueCommand(
      {
        commandType: "DELETE_USER",
        userId: u.userId,
        deviceIds: [u.deviceSerial],
      },
      `Queued deletion of ${u.userId} from ${u.deviceSerial}.`
    );
  };

  const handleSyncTimeAll = async () => {
    const serials =
      deviceFilter !== "ALL"
        ? [deviceFilter]
        : devices.map((d) => d.serialNumber).filter(Boolean);
    if (serials.length === 0) {
      toast.error("No biometric devices registered yet.");
      return;
    }
    await queueCommand(
      { commandType: "SYNC_TIME", deviceList: serials },
      `Queued SyncTime for ${serials.length} device(s).`
    );
  };

  const handlePullLogsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pullDeviceIds.length === 0) {
      toast.error("Select at least one device.");
      return;
    }
    const ok = await queueCommand(
      {
        commandType: "PULL_LOGS",
        deviceList: pullDeviceIds,
        fromDate: pullFromDate.trim(),
        toDate: pullToDate.trim(),
      },
      `Queued PullLogs for ${pullDeviceIds.length} device(s).`
    );
    if (ok) setPullModalOpen(false);
  };

  const handleRefreshUserDetails = async () => {
    const targetDevice =
      deviceFilter !== "ALL" ? deviceFilter : devices[0]?.serialNumber || "";
    if (!targetDevice && !search.trim()) {
      toast.error("Select a device or enter a UserID in search first.");
      return;
    }
    await queueCommand(
      {
        commandType: "GET_USER_DETAILS",
        ...(search.trim() ? { userId: search.trim() } : {}),
        ...(targetDevice ? { deviceId: targetDevice } : {}),
      },
      "Queued GetUserDetails refresh."
    );
  };

  const handleCheckCommands = async (executed: "True" | "False") => {
    await queueCommand(
      {
        commandType: "GET_COMMANDS",
        executed,
        ...(deviceFilter !== "ALL" ? { transferToDevice: deviceFilter } : {}),
      },
      `Queued GetCommands (Executed=${executed}).`
    );
  };

  const toggleDevice = (serial: string, list: string[], setter: (v: string[]) => void) => {
    setter(list.includes(serial) ? list.filter((s) => s !== serial) : [...list, serial]);
  };

  return (
    <div className="space-y-5">
      {/* Terminal Actions Header */}
      <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            TimeWatch Device &amp; User Operations
          </h3>
          <p className="text-xs text-slate-500">
            Commands queue cleanly in Postgres and execute locally via the ANKUR sync worker (Add/Edit/Delete User, User Image, SyncTime, PullLogs, GetCommands).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={openAddModal}
            disabled={submitting}
            className="gap-1.5 text-xs bg-slate-900 hover:bg-slate-800 text-white"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add / Edit User
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleSyncTimeAll}
            disabled={submitting}
            className="gap-1.5 text-xs"
          >
            <Clock className="h-3.5 w-3.5 text-slate-600" />
            Sync Time
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPullDeviceIds(
                deviceFilter !== "ALL"
                  ? [deviceFilter]
                  : devices.map((d) => d.serialNumber)
              );
              setPullModalOpen(true);
            }}
            disabled={submitting}
            className="gap-1.5 text-xs"
          >
            <DownloadCloud className="h-3.5 w-3.5 text-slate-600" />
            Pull Logs
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshUserDetails}
            disabled={submitting}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5 text-slate-600" />
            Fetch User Details
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleCheckCommands("False")}
            disabled={submitting}
            className="gap-1.5 text-xs"
          >
            <Terminal className="h-3.5 w-3.5 text-slate-600" />
            Get Pending HW Commands
          </Button>
        </div>
      </div>

      {/* Enrolled Terminal Users */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold text-xs uppercase tracking-wider text-slate-700">
              Terminal Enrolled Users ({users.length})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search UserID, name, card..."
                className="pl-8 h-8 w-56 text-xs"
              />
            </div>
            <select
              value={deviceFilter}
              onChange={(e) => setDeviceFilter(e.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="ALL">All Devices ({devices.length})</option>
              {devices.map((d) => (
                <option key={d.id} value={d.serialNumber}>
                  {d.name} ({d.serialNumber})
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showDeleted}
                onChange={(e) => setShowDeleted(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show deleted
            </label>
          </div>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Loading terminal users...
          </div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No terminal user records synced yet. Click <strong>Add / Edit User</strong>, <strong>Fetch User Details</strong>, or wait for ANKUR worker sync.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b">
                <tr>
                  <th className="px-4 py-2.5">User ID / Name</th>
                  <th className="px-4 py-2.5">Device Serial</th>
                  <th className="px-4 py-2.5">Card / Access</th>
                  <th className="px-4 py-2.5">Sync Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        {u.photoDataUrl ? (
                          <img
                            src={u.photoDataUrl}
                            alt={u.name}
                            onClick={() =>
                              setPreviewPhoto({
                                userId: u.userId,
                                name: u.name,
                                url: u.photoDataUrl!,
                              })
                            }
                            className="h-7 w-7 rounded object-cover border border-slate-200 cursor-pointer"
                          />
                        ) : null}
                        <div>
                          <div className="font-bold text-slate-900">{u.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            UserID: {u.userId}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">
                      {u.deviceSerial}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600">
                      <div>Card: {u.cardNumber || "—"}</div>
                      {(u.accessFrom || u.accessTo) && (
                        <div className="text-[10px] text-slate-400">
                          {u.accessFrom || "—"} → {u.accessTo || "—"}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {u.isDeleted ? (
                        <Badge className="bg-slate-100 text-slate-600 border-slate-200">
                          Deleted
                        </Badge>
                      ) : u.syncStatus === "SYNCED" ? (
                        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                          Synced
                        </Badge>
                      ) : u.syncStatus === "ERROR" ? (
                        <Badge className="bg-rose-50 text-rose-700 border-rose-200">
                          Error
                        </Badge>
                      ) : (
                        <Badge className="bg-amber-50 text-amber-700 border-amber-200">
                          {u.syncStatus}
                        </Badge>
                      )}
                      {u.lastError && (
                        <div className="text-[10px] text-rose-600 mt-0.5 max-w-[200px] truncate">
                          {u.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          disabled={submitting}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                          title="Edit User (AddUser upsert)"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        {(() => {
                          const photoLoading = commands.some(
                            (c) =>
                              c.commandType === "GET_USER_IMAGE" &&
                              c.targetUserId === u.userId &&
                              c.deviceSerial === u.deviceSerial &&
                              (c.status === "PENDING" || c.status === "PROCESSING")
                          );
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                if (u.photoDataUrl && u.photoDataUrl.startsWith("data:image/")) {
                                  setPreviewPhoto({
                                    userId: u.userId,
                                    name: u.name,
                                    url: u.photoDataUrl,
                                  });
                                } else {
                                  void queueCommand(
                                    {
                                      commandType: "GET_USER_IMAGE",
                                      deviceId: u.deviceSerial,
                                      userId: u.userId,
                                    },
                                    `Fetching face image for ${u.name} (${u.userId})...`,
                                    { userId: u.userId, name: u.name }
                                  );
                                }
                              }}
                              disabled={submitting || photoLoading}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-60"
                              title="GetUserImage"
                            >
                              {photoLoading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <ImageIcon className="h-3 w-3" />
                              )}
                              {photoLoading ? "Fetching..." : "Photo"}
                            </button>
                          );
                        })()}
                        {!u.isDeleted && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            disabled={submitting}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                            title="DeleteUser from device"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Hardware Command Execution Queue */}
      <div className="bg-white border border-slate-200/80 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between">
          <span className="font-bold text-xs uppercase tracking-wider text-slate-700">
            Command Queue &amp; Execution Log ({commands.length})
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => loadData(false)}
            className="h-7 text-xs gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </Button>
        </div>

        {commands.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No terminal commands queued yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b">
                <tr>
                  <th className="px-4 py-2.5">Command</th>
                  <th className="px-4 py-2.5">Target Device / User</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Response</th>
                  <th className="px-4 py-2.5">Requested</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {commands.map((cmd) => (
                  <tr key={cmd.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5 font-mono font-bold text-slate-900 text-[11px]">
                      {cmd.commandType}
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div className="font-mono text-slate-700">
                        {cmd.deviceSerial || "—"}
                      </div>
                      {cmd.targetUserId && (
                        <div className="text-slate-500 font-mono">
                          User: {cmd.targetUserId}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {cmd.status === "COMPLETED" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" /> Completed
                        </span>
                      )}
                      {cmd.status === "FAILED" && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                          <AlertCircle className="h-3 w-3" /> Failed
                        </span>
                      )}
                      {(cmd.status === "PENDING" || cmd.status === "PROCESSING") && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          <Loader2 className="h-3 w-3 animate-spin" /> {cmd.status}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600 max-w-xs">
                      <div className="flex items-center gap-2">
                        <div className="truncate flex-1" title={cmd.responseMessage || ""}>
                          {cmd.responseMessage || "Waiting for ANKUR sync worker..."}
                        </div>
                        {cmd.status === "FAILED" && (
                          <button
                            type="button"
                            onClick={() => void handleRetryCommand(cmd)}
                            disabled={submitting}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 shrink-0 cursor-pointer"
                            title="Retry command"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            Retry
                          </button>
                        )}
                      </div>
                      {cmd.resultPayload != null && (
                        <details className="mt-1">
                          <summary className="text-[10px] text-slate-400 cursor-pointer">
                            Inspect result JSON
                          </summary>
                          <pre className="mt-1 p-2 bg-slate-900 text-slate-100 rounded text-[10px] max-h-36 overflow-auto">
                            {JSON.stringify(cmd.resultPayload, null, 2)}
                          </pre>
                        </details>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      <div>{cmd.requestedByName || "HR Admin"}</div>
                      <div>
                        {new Date(cmd.createdAt).toLocaleString("en-IN")}
                        {cmd.executedAt && (
                          <span className="ml-1 text-[10px] text-slate-400">
                            (
                            {Math.max(
                              0,
                              (new Date(cmd.executedAt).getTime() -
                                new Date(cmd.createdAt).getTime()) /
                                1000
                            ).toFixed(1)}
                            s)
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit User Modal */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                {isEditMode ? "Edit Terminal User (AddUser)" : "Enroll Terminal User (AddUser)"}
              </h4>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    UserID *
                  </label>
                  <Input
                    value={formUserId}
                    onChange={(e) => setFormUserId(e.target.value)}
                    disabled={isEditMode}
                    placeholder="e.g. 9004 or F100523"
                    required
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Name *
                  </label>
                  <Input
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Employee Full Name"
                    required
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Card (Optional)
                  </label>
                  <Input
                    value={formCard}
                    onChange={(e) => setFormCard(e.target.value)}
                    placeholder="12345878"
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Access From
                  </label>
                  <Input
                    value={formAccessFrom}
                    onChange={(e) => setFormAccessFrom(e.target.value)}
                    placeholder="2026-01-01 00:00:00"
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Access To
                  </label>
                  <Input
                    value={formAccessTo}
                    onChange={(e) => setFormAccessTo(e.target.value)}
                    placeholder="2028-12-31 23:59:59"
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Target Device(s) *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto border border-slate-200 rounded-md p-2.5">
                  {devices.map((d) => (
                    <label
                      key={d.serialNumber}
                      className="flex items-center gap-2 text-[11px] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={formDeviceIds.includes(d.serialNumber)}
                        onChange={() =>
                          toggleDevice(d.serialNumber, formDeviceIds, setFormDeviceIds)
                        }
                      />
                      <span className="font-medium text-slate-800 truncate">{d.name}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        ({d.serialNumber})
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setUserModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submitting}
                  className="bg-slate-900 hover:bg-slate-800 text-white"
                >
                  {submitting ? "Queuing..." : "Queue AddUser Command"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pull Logs Modal */}
      {pullModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Pull Logs From Devices (PullLogs)
              </h4>
              <button
                type="button"
                onClick={() => setPullModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePullLogsSubmit} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    FromDate (YYYY-MM-DD HH:mm)
                  </label>
                  <Input
                    value={pullFromDate}
                    onChange={(e) => setPullFromDate(e.target.value)}
                    required
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    ToDate (YYYY-MM-DD HH:mm)
                  </label>
                  <Input
                    value={pullToDate}
                    onChange={(e) => setPullToDate(e.target.value)}
                    required
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Target Device(s)
                </label>
                <div className="space-y-1 max-h-36 overflow-y-auto border border-slate-200 rounded-md p-2.5">
                  {devices.map((d) => (
                    <label
                      key={d.serialNumber}
                      className="flex items-center gap-2 text-[11px] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={pullDeviceIds.includes(d.serialNumber)}
                        onChange={() =>
                          toggleDevice(d.serialNumber, pullDeviceIds, setPullDeviceIds)
                        }
                      />
                      <span className="font-medium">{d.name}</span>
                      <span className="font-mono text-slate-400">({d.serialNumber})</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPullModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submitting}
                  className="bg-slate-900 hover:bg-slate-800 text-white"
                >
                  Queue PullLogs
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Photo Preview Modal */}
      {previewPhoto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl p-5 max-w-xs w-full space-y-3 text-center">
            <div className="flex items-center justify-between">
              <div className="text-left">
                <div className="text-sm font-bold text-slate-900">{previewPhoto.name}</div>
                <div className="text-xs font-mono text-slate-500">{previewPhoto.userId}</div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewPhoto.url}
              alt={previewPhoto.name}
              className="w-48 h-48 mx-auto rounded-lg object-cover border border-slate-200"
            />
          </div>
        </div>
      )}
    </div>
  );
}
