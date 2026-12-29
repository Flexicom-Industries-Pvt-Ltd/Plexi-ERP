"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RefreshCw, Wrench, X, AlertTriangle, LoaderCircle } from "lucide-react";

/**
 * Worker-safe PWA recovery controls.
 *
 * Refresh keeps the current service-worker registration and application data.
 * Repair removes only this application's Workbox/runtime caches, unregisters
 * same-origin service workers, and reloads from the network. It deliberately
 * does not clear cookies, localStorage, IndexedDB, or authentication state.
 */
export function PwaRecoveryControl() {
  const [isOpen, setIsOpen] = useState(false);
  const [isRepairing, setIsRepairing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshErp = async () => {
    // Apply a waiting Workbox update first, if one exists, then reload once
    // the new worker controls this page. Never clear user data for a normal refresh.
    try {
      if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) {
          await registration.update().catch(() => undefined);
          if (registration.waiting) {
            const onControllerChange = () => window.location.reload();
            navigator.serviceWorker.addEventListener("controllerchange", onControllerChange, { once: true });
            registration.waiting.postMessage({ type: "SKIP_WAITING" });
            window.setTimeout(() => window.location.reload(), 5000);
            return;
          }
        }
      }
    } catch (cause) {
      console.warn("[PWA recovery] Update check failed; doing a normal reload:", cause);
    }
    window.location.reload();
  };

  const repairPwa = async () => {
    setError(null);

    if (!navigator.onLine) {
      setError("Connect the tablet to the internet or factory Wi-Fi before repairing the app.");
      return;
    }

    const confirmed = window.confirm(
      "Repair the ERP app? This will clear its cached app files and reload it. Unsaved form entries may be lost."
    );
    if (!confirmed) return;

    setIsRepairing(true);
    try {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }

      if ("caches" in window) {
        const appCacheNames = new Set([
          "static-assets",
          "apis-network-only",
          "dashboard-network-only",
          "auth-network-only",
        ]);
        const cacheNames = await window.caches.keys();
        await Promise.all(
          cacheNames
            .filter((name) => appCacheNames.has(name) || name.startsWith("workbox-"))
            .map((name) => window.caches.delete(name))
        );
      }

      window.location.reload();
    } catch (cause) {
      console.error("[PWA recovery] Repair failed:", cause);
      setError("Repair could not finish. Please ask your supervisor to restart the ERP.");
      setIsRepairing(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-[90]">
      {isOpen ? (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby="pwa-recovery-title"
          className="mb-2 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-border bg-background p-4 text-foreground shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 id="pwa-recovery-title" className="text-sm font-semibold">
                ERP recovery
              </h2>
              <p className="text-xs text-muted-foreground">
                Use if the ERP screen is stuck or behaving incorrectly.
              </p>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Close recovery panel"
              onClick={() => setIsOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="grid gap-2">
            <Button type="button" className="w-full" onClick={refreshErp}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh ERP
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={isRepairing}
              onClick={repairPwa}
            >
              {isRepairing ? (
                <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Wrench className="mr-2 h-4 w-4" />
              )}
              {isRepairing ? "Repairing app…" : "Repair PWA and reload"}
            </Button>
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Repair needs an internet connection. Save any open entry first;
              unsaved changes may be lost.
            </p>
          </div>
          {error ? (
            <p role="alert" className="mt-2 text-xs font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}

      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="h-10 rounded-full px-4 shadow-lg"
        aria-expanded={isOpen}
        aria-controls="pwa-recovery-title"
        onClick={() => setIsOpen((open) => !open)}
      >
        <Wrench className="mr-2 h-4 w-4" />
        App recovery
      </Button>
    </div>
  );
}
