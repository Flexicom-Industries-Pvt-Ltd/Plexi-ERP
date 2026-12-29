"use client";

import React, { useCallback, useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import {
  Download,
  Lock,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
} from "lucide-react";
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
import {
  collectClientDeviceContext,
  isAndroidNativeApp,
  isElectron,
  type PlexiAndroidBridge,
} from "@/lib/pwa/pwa-utils";
import { toast } from "sonner";

interface HeartbeatState {
  id: string;
  deviceToken: string;
  name: string;
  deviceClass: "PC" | "TABLET" | "PHONE";
  runtime: "ELECTRON" | "ANDROID_APK" | "PWA" | "BROWSER";
  accessStatus: "APPROVED" | "PENDING" | "BLOCKED";
  kioskLocked: boolean;
  requireAndroidApk: boolean;
  blockedByApkPolicy: boolean;
  isSuperAdmin: boolean;
}

export function DeviceSessionGuard({ children }: { children: React.ReactNode }) {
  const [policy, setPolicy] = useState<HeartbeatState | null>(null);
  const [checking, setChecking] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [tapCount, setTapCount] = useState(0);

  const syncDevicePolicy = useCallback(async (manual = false) => {
    if (manual) setChecking(true);
    try {
      const ctx = await collectClientDeviceContext();
      const res = await fetch("/api/devices/heartbeat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(ctx.deviceToken ? { "x-device-token": ctx.deviceToken } : {}),
        },
        body: JSON.stringify(ctx),
      });
      if (!res.ok) return;
      const data: HeartbeatState = await res.json();
      setPolicy(data);

      // Persist token locally for fast header correlation
      if (data.deviceToken && typeof window !== "undefined") {
        try {
          window.localStorage?.setItem("plexi_device_token_client", data.deviceToken);
        } catch {}
      }

      // Push live Kiosk policy to native wrappers (Electron Desktop / Android Kiosk APK)
      if (isElectron()) {
        const electronBridge = (window as unknown as {
          electron?: { setKioskLock?: (locked: boolean) => Promise<boolean> };
        }).electron;
        electronBridge?.setKioskLock?.(Boolean(data.kioskLocked)).catch(() => {});
      }

      if (isAndroidNativeApp()) {
        const androidBridge = (window as unknown as { PlexiAndroid?: PlexiAndroidBridge })
          .PlexiAndroid;
        androidBridge?.setKioskLock?.(Boolean(data.kioskLocked), data.deviceToken);
      }
    } catch {
      // Fail-open on transient network hiccup so factory floor work isn't interrupted offline
    } finally {
      if (manual) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void syncDevicePolicy(false);
    const interval = setInterval(() => {
      void syncDevicePolicy(false);
    }, 12000);

    const onFocusOrOnline = () => void syncDevicePolicy(false);
    window.addEventListener("focus", onFocusOrOnline);
    window.addEventListener("online", onFocusOrOnline);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocusOrOnline);
      window.removeEventListener("online", onFocusOrOnline);
    };
  }, [syncDevicePolicy]);

  // Global shortcut Ctrl+Shift+Alt+U for Superadmin offline Kiosk PIN unlock
  useEffect(() => {
    if (!policy?.kioskLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.altKey && e.key.toLowerCase() === "u") {
        e.preventDefault();
        setPinModalOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [policy?.kioskLocked]);

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setVerifyingPin(true);
    try {
      const res = await fetch("/api/devices/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin: pinInput.trim(),
          deviceToken: policy?.deviceToken,
          unlockInDb: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.valid) {
        throw new Error(json?.error || "Invalid PIN");
      }
      toast.success("Device Kiosk Lock disabled");
      setPinModalOpen(false);
      setPinInput("");
      if (isElectron()) {
        const electronBridge = (window as unknown as {
          electron?: { setKioskLock?: (locked: boolean) => Promise<boolean> };
        }).electron;
        await electronBridge?.setKioskLock?.(false);
      }
      if (isAndroidNativeApp()) {
        const androidBridge = (window as unknown as { PlexiAndroid?: PlexiAndroidBridge })
          .PlexiAndroid;
        androidBridge?.setKioskLock?.(false, policy?.deviceToken);
      }
      await syncDevicePolicy(true);
    } catch (err: any) {
      toast.error(err?.message || "Invalid emergency PIN");
    } finally {
      setVerifyingPin(false);
    }
  };

  const DeviceIcon =
    policy?.deviceClass === "TABLET"
      ? Tablet
      : policy?.deviceClass === "PHONE"
      ? Smartphone
      : Monitor;

  // Hard Gate 1: Device blocked or pending Superadmin approval
  if (policy && (policy.accessStatus === "PENDING" || policy.accessStatus === "BLOCKED")) {
    const isBlocked = policy.accessStatus === "BLOCKED";
    return (
      <div className="min-h-[82vh] flex items-center justify-center p-4 bg-[#f8fafc]">
        <div className="max-w-md w-full rounded-2xl bg-white border border-slate-200/80 shadow-xl p-6 sm:p-8 text-center space-y-5">
          <div
            className={`mx-auto h-14 w-14 rounded-2xl border flex items-center justify-center ${
              isBlocked
                ? "bg-rose-50 border-rose-200 text-rose-600"
                : "bg-amber-50 border-amber-200 text-amber-600"
            }`}
          >
            <ShieldAlert className="h-7 w-7" />
          </div>

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-slate-600">
              <DeviceIcon className="h-3.5 w-3.5" />
              {policy.deviceClass} • {policy.runtime.replace("_", " ")}
            </span>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              {isBlocked ? "Device Access Revoked" : "Waiting for Superadmin Approval"}
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              {isBlocked
                ? "This device has been blocked by IT / Superadmin. Contact administration to restore access."
                : "For security, this device must be approved once inside Settings → Device Control before it can open Plexi ERP."}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Device Name</span>
              <span className="font-semibold text-slate-800">{policy.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Reference ID</span>
              <span className="font-mono font-semibold text-slate-700">
                #{policy.id.slice(-8).toUpperCase()}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <Button
              type="button"
              onClick={() => syncDevicePolicy(true)}
              disabled={checking}
              className="flex-1 h-9 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking..." : "Check Approval Status"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => signOut({ callbackUrl: "/auth/login" })}
              className="h-9 rounded-xl text-xs"
            >
              <LogOut className="h-3.5 w-3.5 mr-1.5" />
              Sign Out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Hard Gate 2: Admin requires official Plexi-ERP.apk instead of Chrome mobile browser
  if (policy?.blockedByApkPolicy) {
    return (
      <div className="min-h-[82vh] flex items-center justify-center p-4 bg-[#f8fafc]">
        <div className="max-w-md w-full rounded-2xl bg-white border border-slate-200/80 shadow-xl p-6 sm:p-8 text-center space-y-5">
          <div className="mx-auto h-14 w-14 rounded-2xl border bg-sky-50 border-sky-200 text-sky-600 flex items-center justify-center">
            <Smartphone className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Official Android App Required
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Mobile browser access is disabled by policy. Download and open the official{" "}
              <strong>Plexi-ERP.apk</strong> app on this device.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <a
              href="/api/mobile/download"
              download="Plexi-ERP.apk"
              className="inline-flex items-center justify-center h-10 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold shadow-sm"
            >
              <Download className="h-4 w-4 mr-2" />
              Download Plexi-ERP.apk
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={() => signOut({ callbackUrl: "/auth/login" })}
              className="h-9 rounded-xl text-xs"
            >
              Sign Out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {children}

      {/* Discreet Kiosk Lock Pill (5 taps opens Emergency Admin PIN Unlock) */}
      {policy?.kioskLocked && (
        <button
          type="button"
          onClick={() => {
            const next = tapCount + 1;
            if (next >= 5) {
              setTapCount(0);
              setPinModalOpen(true);
            } else {
              setTapCount(next);
            }
          }}
          title="Kiosk Locked by Superadmin (5 taps for Admin PIN)"
          className="fixed bottom-3 right-3 z-40 inline-flex items-center gap-1.5 rounded-full bg-slate-900/85 backdrop-blur-md text-white px-2.5 py-1 text-[10px] font-mono shadow-md border border-slate-700/80 opacity-75 hover:opacity-100 transition-opacity"
        >
          <Lock className="h-3 w-3 text-sky-400" />
          <span>KIOSK LOCKED</span>
        </button>
      )}

      {/* Emergency Admin PIN Modal */}
      <Dialog open={pinModalOpen} onOpenChange={setPinModalOpen}>
        <DialogContent className="sm:max-w-sm w-[92vw] p-6 rounded-2xl">
          <DialogHeader className="pb-2 border-b border-slate-100">
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-sky-600" />
              Admin Kiosk Unlock
            </DialogTitle>
            <DialogDescription className="text-xs">
              Enter the Superadmin Emergency Unlock PIN to release kiosk lock on {policy?.name}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleVerifyPin} className="space-y-4 pt-2 text-xs">
            <Input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter 4–8 digit PIN"
              autoFocus
              className="h-10 rounded-xl font-mono text-center text-base tracking-[0.35em]"
            />
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPinModalOpen(false)}
                className="h-9 rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={verifyingPin}
                className="h-9 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
              >
                {verifyingPin ? "Verifying..." : "Unlock Device"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
