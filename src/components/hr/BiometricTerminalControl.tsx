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
  MoreHorizontal,
  ChevronDown,
  ChevronRight,
  Radio,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { toast } from "sonner";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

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
  onDevicesChanged,
}: {
  devices: BiometricDeviceSummary[];
  onDevicesChanged?: () => void;
}) {
  const { canCreate, canUpdate, canDelete } = useModulePermissions([
    "HR",
    "SETTINGS",
    "DATA_CENTRE",
  ]);
  const [users, setUsers] = useState<TerminalUserRow[]>([]);
  const [commands, setCommands] = useState<BiometricCommandRow[]>([]);
  const [search, setSearch] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("ALL");
  const [showDeleted, setShowDeleted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);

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
          fetch("/api/hr/biometric-commands?limit=30"),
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

          if (
            nextCommands.some(
              (c) => c.status === "PENDING" || c.status === "PROCESSING"
            )
          ) {
            setQueueOpen(true);
          }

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
      if (document.visibilityState === "visible") {
        loadData(true);
      }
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
      setQueueOpen(true);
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

  const handleDeleteDevice = async (dev: BiometricDeviceSummary) => {
    if (
      !window.confirm(
        `Remove stale biometric device "${dev.name}" (${dev.serialNumber})? Historical punches will be preserved.`
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/hr/devices?id=${encodeURIComponent(dev.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        throw new Error(json?.error?.message || json?.error || "Delete failed");
      }
      toast.success(`Removed ${dev.name}`);
      onDevicesChanged?.();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to remove device");
    }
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

  const handleSyncTime = async (targetSerial?: string) => {
    const serials = targetSerial
      ? [targetSerial]
      : deviceFilter !== "ALL"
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

  const openPullLogsFor = (serials?: string[]) => {
    setPullDeviceIds(
      serials && serials.length > 0
        ? serials
        : deviceFilter !== "ALL"
          ? [deviceFilter]
          : devices.map((d) => d.serialNumber)
    );
    setPullModalOpen(true);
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

  const handleRefreshUserDetails = async (targetSerial?: string) => {
    const targetDevice =
      targetSerial ||
      (deviceFilter !== "ALL" ? deviceFilter : devices[0]?.serialNumber || "");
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

  const handlePhotoAction = (u: TerminalUserRow) => {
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
  };

  const toggleDevice = (serial: string, list: string[], setter: (v: string[]) => void) => {
    setter(list.includes(serial) ? list.filter((s) => s !== serial) : [...list, serial]);
  };

  const runningCmdCount = commands.filter(
    (c) => c.status === "PENDING" || c.status === "PROCESSING"
  ).length;
  const failedCmdCount = commands.filter((c) => c.status === "FAILED").length;

  return (
    <div className="space-y-4">
      {/* 1. Compact Terminal Device Grid */}
      {devices.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {devices.map((d) => {
            const online = d.status === "ONLINE";
            return (
              <Card
                key={d.id}
                className="border-border/60 bg-card px-3.5 py-3 shadow-2xs space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          online ? "bg-emerald-500" : "bg-slate-300"
                        }`}
                      />
                      <h4 className="text-xs font-semibold text-foreground truncate">
                        {d.name}
                      </h4>
                    </div>
                    <p className="text-[11px] font-mono text-muted-foreground mt-0.5 truncate">
                      {d.serialNumber} • {d.ipAddress || "LAN"}
                    </p>
                  </div>

                  {(canUpdate || canDelete) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground shrink-0"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end" className="w-48 text-xs">
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>{d.name}</DropdownMenuLabel>
                          {canUpdate && (
                            <>
                              <DropdownMenuItem
                                onClick={() => void handleSyncTime(d.serialNumber)}
                                className="gap-2 cursor-pointer"
                              >
                                <Clock className="h-3.5 w-3.5" />
                                Sync Device Clock
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => openPullLogsFor([d.serialNumber])}
                                className="gap-2 cursor-pointer"
                              >
                                <DownloadCloud className="h-3.5 w-3.5" />
                                Pull Logs
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => void handleRefreshUserDetails(d.serialNumber)}
                                className="gap-2 cursor-pointer"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Fetch Enrolled Users
                              </DropdownMenuItem>
                            </>
                          )}
                          {canUpdate && canDelete && <DropdownMenuSeparator />}
                          {canDelete && (
                            <DropdownMenuItem
                              onClick={() => void handleDeleteDevice(d)}
                              className="gap-2 cursor-pointer text-rose-600 focus:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove Device
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1.5 border-t border-border/50">
                  <span className="tabular-nums">
                    {d.userCount} users ({d.faceCount} faces)
                  </span>
                  <span className="tabular-nums">
                    {d.lastLogAt
                      ? new Date(d.lastLogAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "Active"}
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* 2. Enrolled Terminal Users (Clean Toolbar + Responsive Mobile/Desktop Views) */}
      <Card className="border-border/60 bg-card overflow-hidden shadow-2xs">
        <div className="px-4 py-3 border-b border-border/60 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-primary shrink-0" />
            <span className="text-xs sm:text-sm font-semibold text-foreground">
              Enrolled Users
            </span>
            <Badge variant="secondary" className="text-[11px] tabular-nums">
              {users.length}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, name, card..."
                className="pl-8 h-8 w-full sm:w-48 text-xs"
              />
            </div>

            <select
              value={deviceFilter}
              onChange={(e) => setDeviceFilter(e.target.value)}
              className="h-8 rounded-md border border-border/70 bg-background px-2.5 text-xs text-foreground"
            >
              <option value="ALL">All Terminals ({devices.length})</option>
              {devices.map((d) => (
                <option key={d.id} value={d.serialNumber}>
                  {d.name}
                </option>
              ))}
            </select>

            {canCreate && (
              <Button
                size="sm"
                onClick={openAddModal}
                disabled={submitting}
                className="h-8 gap-1.5 text-xs font-medium"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Enroll User
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    className="h-8 gap-1.5 text-xs font-medium"
                  >
                    <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="hidden sm:inline">Device Tools</span>
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-56 text-xs">
                <DropdownMenuGroup>
                  {canUpdate && (
                    <>
                      <DropdownMenuLabel>TimeWatch Operations</DropdownMenuLabel>
                      <DropdownMenuItem
                        onClick={() => void handleSyncTime()}
                        className="gap-2 cursor-pointer"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Sync Clock (Selected/All)
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => openPullLogsFor()}
                        className="gap-2 cursor-pointer"
                      >
                        <DownloadCloud className="h-3.5 w-3.5" />
                        Pull Historical Logs
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => void handleRefreshUserDetails()}
                        className="gap-2 cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Fetch User Details
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => void handleCheckCommands("False")}
                        className="gap-2 cursor-pointer"
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        Check Pending HW Commands
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem
                    onClick={() => setShowDeleted((v) => !v)}
                    className="gap-2 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {showDeleted ? "Hide Deleted Users" : "Show Deleted Users"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void loadData(false)}
                    className="gap-2 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh List
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            Loading terminal users...
          </div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            No terminal user records found. Click <strong>Enroll User</strong> or open{" "}
            <strong>Device Tools</strong> to fetch details.
          </div>
        ) : (
          <>
            {/* Mobile PWA Cards */}
            <div className="divide-y divide-border/50 md:hidden">
              {users.map((u) => {
                const photoLoading = commands.some(
                  (c) =>
                    c.commandType === "GET_USER_IMAGE" &&
                    c.targetUserId === u.userId &&
                    c.deviceSerial === u.deviceSerial &&
                    (c.status === "PENDING" || c.status === "PROCESSING")
                );
                return (
                  <div key={u.id} className="p-3.5 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {u.photoDataUrl ? (
                        <img
                          src={u.photoDataUrl}
                          alt={u.name}
                          onClick={() => handlePhotoAction(u)}
                          className="h-9 w-9 rounded-lg object-cover border border-border shrink-0 cursor-pointer"
                        />
                      ) : (
                        <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-xs font-semibold text-muted-foreground shrink-0">
                          {u.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground truncate">
                          {u.name}
                        </p>
                        <p className="text-[11px] font-mono text-muted-foreground truncate">
                          #{u.userId} • {u.deviceSerial}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={submitting || photoLoading}
                        onClick={() => handlePhotoAction(u)}
                        className="h-8 w-8 text-muted-foreground"
                        title="Photo"
                      >
                        {photoLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ImageIcon className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      {canUpdate && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={submitting}
                          onClick={() => openEditModal(u)}
                          className="h-8 w-8 text-muted-foreground"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && !u.isDeleted && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={submitting}
                          onClick={() => handleDeleteUser(u)}
                          className="h-8 w-8 text-rose-600"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Minimal Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground font-medium border-b border-border/60">
                  <tr>
                    <th className="px-4 py-2.5">User</th>
                    <th className="px-4 py-2.5">Device Serial</th>
                    <th className="px-4 py-2.5">Card / Access</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right w-28">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {users.map((u) => {
                    const photoLoading = commands.some(
                      (c) =>
                        c.commandType === "GET_USER_IMAGE" &&
                        c.targetUserId === u.userId &&
                        c.deviceSerial === u.deviceSerial &&
                        (c.status === "PENDING" || c.status === "PROCESSING")
                    );
                    return (
                      <tr key={u.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            {u.photoDataUrl ? (
                              <img
                                src={u.photoDataUrl}
                                alt={u.name}
                                onClick={() => handlePhotoAction(u)}
                                className="h-7 w-7 rounded object-cover border border-border cursor-pointer"
                              />
                            ) : null}
                            <div>
                              <div className="font-semibold text-foreground">{u.name}</div>
                              <div className="text-[11px] font-mono text-muted-foreground">
                                {u.userId}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                          {u.deviceSerial}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-muted-foreground">
                          <div>{u.cardNumber || "—"}</div>
                          {(u.accessFrom || u.accessTo) && (
                            <div className="text-[10px]">
                              {u.accessFrom || "—"} → {u.accessTo || "—"}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {u.isDeleted ? (
                            <Badge variant="outline" className="text-[11px] text-muted-foreground">
                              Deleted
                            </Badge>
                          ) : u.syncStatus === "SYNCED" ? (
                            <Badge
                              variant="outline"
                              className="text-[11px] bg-emerald-500/10 text-emerald-700 border-emerald-500/20"
                            >
                              Synced
                            </Badge>
                          ) : u.syncStatus === "ERROR" ? (
                            <Badge
                              variant="outline"
                              className="text-[11px] bg-rose-500/10 text-rose-700 border-rose-500/20"
                            >
                              Error
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[11px] bg-amber-500/10 text-amber-700 border-amber-500/20"
                            >
                              {u.syncStatus}
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handlePhotoAction(u)}
                              disabled={submitting || photoLoading}
                              title="View / Fetch Face Photo"
                              className="h-7 w-7 text-muted-foreground hover:text-foreground"
                            >
                              {photoLoading ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ImageIcon className="h-3.5 w-3.5" />
                              )}
                            </Button>
                            {canUpdate && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => openEditModal(u)}
                                disabled={submitting}
                                title="Edit Terminal User"
                                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {canDelete && !u.isDeleted && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleDeleteUser(u)}
                                disabled={submitting}
                                title="Delete User from Device"
                                className="h-7 w-7 text-muted-foreground hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* 3. Collapsible Command Queue Accordion */}
      <Card className="border-border/60 bg-card overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => setQueueOpen((v) => !v)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-muted/30 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2 text-xs">
            {queueOpen ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
            <span className="font-semibold text-foreground">
              Command Activity Log ({commands.length})
            </span>
            {runningCmdCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                <Loader2 className="h-3 w-3 animate-spin" /> {runningCmdCount} running
              </span>
            )}
            {failedCmdCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                {failedCmdCount} failed
              </span>
            )}
          </div>
          <span className="text-[11px] text-muted-foreground">
            {queueOpen ? "Hide" : "Show"}
          </span>
        </button>

        {queueOpen && (
          <div className="border-t border-border/60">
            {commands.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                No terminal commands queued yet.
              </div>
            ) : (
              <div className="divide-y divide-border/50">
                {commands.map((cmd) => (
                  <div
                    key={cmd.id}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 shrink-0">
                        {cmd.status === "COMPLETED" ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : cmd.status === "FAILED" ? (
                          <AlertCircle className="h-4 w-4 text-rose-600" />
                        ) : (
                          <Loader2 className="h-4 w-4 text-amber-600 animate-spin" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-semibold text-foreground">
                            {cmd.commandType}
                          </span>
                          <span className="text-[11px] font-mono text-muted-foreground">
                            {cmd.deviceSerial || "ALL"}
                            {cmd.targetUserId ? ` • User ${cmd.targetUserId}` : ""}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {cmd.responseMessage || "Waiting for ANKUR sync worker..."}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {new Date(cmd.createdAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      {cmd.status === "FAILED" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={submitting}
                          onClick={() => void handleRetryCommand(cmd)}
                          className="h-7 gap-1 px-2 text-[11px] text-rose-700 border-rose-500/30"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Enroll / Edit User Dialog */}
      <Dialog open={userModalOpen} onOpenChange={setUserModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {isEditMode ? "Edit Terminal User" : "Enroll Terminal User"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Queues an AddUser command executed on selected terminals via ANKUR.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveUser} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-foreground mb-1">UserID *</label>
                <Input
                  value={formUserId}
                  onChange={(e) => setFormUserId(e.target.value)}
                  disabled={isEditMode}
                  placeholder="e.g. 9004"
                  required
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1">Name *</label>
                <Input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Full Name"
                  required
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block font-medium text-foreground mb-1">Card</label>
                <Input
                  value={formCard}
                  onChange={(e) => setFormCard(e.target.value)}
                  placeholder="Optional"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1">Access From</label>
                <Input
                  value={formAccessFrom}
                  onChange={(e) => setFormAccessFrom(e.target.value)}
                  placeholder="2026-01-01 00:00:00"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1">Access To</label>
                <Input
                  value={formAccessTo}
                  onChange={(e) => setFormAccessTo(e.target.value)}
                  placeholder="2028-12-31 23:59:59"
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-foreground mb-1.5">
                Target Terminals *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto border border-border rounded-md p-2.5">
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
                    <span className="font-medium truncate">{d.name}</span>
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setUserModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? "Queuing..." : "Save & Queue"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pull Logs Dialog */}
      <Dialog open={pullModalOpen} onOpenChange={setPullModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">Pull Historical Device Logs</DialogTitle>
            <DialogDescription className="text-xs">
              Fetches stored attendance logs directly from the selected TimeWatch devices.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handlePullLogsSubmit} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-foreground mb-1">From</label>
                <Input
                  value={pullFromDate}
                  onChange={(e) => setPullFromDate(e.target.value)}
                  required
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1">To</label>
                <Input
                  value={pullToDate}
                  onChange={(e) => setPullToDate(e.target.value)}
                  required
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-foreground mb-1.5">Terminals</label>
              <div className="space-y-1 max-h-32 overflow-y-auto border border-border rounded-md p-2.5">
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
                    <span className="font-mono text-muted-foreground">({d.serialNumber})</span>
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setPullModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                Queue PullLogs
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Face Photo Preview Dialog */}
      <Dialog open={Boolean(previewPhoto)} onOpenChange={(open) => !open && setPreviewPhoto(null)}>
        <DialogContent className="max-w-xs text-center">
          <DialogHeader>
            <DialogTitle className="text-sm">{previewPhoto?.name}</DialogTitle>
            <DialogDescription className="text-xs font-mono">
              UserID: {previewPhoto?.userId}
            </DialogDescription>
          </DialogHeader>
          {previewPhoto && (
            <img
              src={previewPhoto.url}
              alt={previewPhoto.name}
              className="w-48 h-48 mx-auto rounded-lg object-cover border border-border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
