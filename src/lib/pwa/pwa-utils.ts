/**
 * PWA & Native Client Utility Functions for Device Classification, Installation Tracking, and Policy Sync
 */

export const PWA_STORAGE_KEYS = {
  INSTALLED: "plexi_pwa_installed",
  DISMISSED_UNTIL: "plexi_pwa_dismissed_until",
  DEVICE_TOKEN: "plexi_device_token_client",
} as const;

export const PWA_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7-day dismissal memory

export interface PlexiAndroidBridge {
  isNativeApp?: boolean;
  getDeviceId?: () => string;
  getDeviceModel?: () => string;
  getAppVersion?: () => string;
  setKioskLock?: (locked: boolean, deviceToken?: string) => void;
  isKioskLocked?: () => boolean;
}

export function isPwaStandalone(win?: Window): boolean {
  if (typeof window === "undefined" && !win) return false;
  const w = win || window;

  const isStandalone = w.matchMedia?.("(display-mode: standalone)")?.matches ?? false;
  const isFullscreen = w.matchMedia?.("(display-mode: fullscreen)")?.matches ?? false;
  const isMinimalUi = w.matchMedia?.("(display-mode: minimal-ui)")?.matches ?? false;
  const isIosStandalone = (w.navigator as unknown as { standalone?: boolean })?.standalone === true;
  const isAndroidWebApk = Boolean(w.document?.referrer?.startsWith("android-app://"));
  const hasPwaParam = Boolean(
    w.location?.search?.includes("source=pwa") || w.location?.search?.includes("mode=standalone")
  );

  let isMarkedInstalled = false;
  try {
    isMarkedInstalled = w.localStorage?.getItem(PWA_STORAGE_KEYS.INSTALLED) === "true";
  } catch {
    // Ignore private browsing storage restrictions
  }

  return (
    isStandalone ||
    isFullscreen ||
    isMinimalUi ||
    isIosStandalone ||
    isAndroidWebApk ||
    hasPwaParam ||
    isMarkedInstalled
  );
}

export function isPromptDismissed(win?: Window): boolean {
  if (typeof window === "undefined" && !win) return false;
  const w = win || window;
  try {
    const dismissedUntil = w.localStorage?.getItem(PWA_STORAGE_KEYS.DISMISSED_UNTIL);
    if (!dismissedUntil) return false;
    const expiry = parseInt(dismissedUntil, 10);
    return !isNaN(expiry) && Date.now() < expiry;
  } catch {
    return false;
  }
}

export function markPromptDismissed(
  win?: Window,
  cooldownMs: number = PWA_DISMISS_COOLDOWN_MS
): void {
  if (typeof window === "undefined" && !win) return;
  const w = win || window;
  try {
    w.localStorage?.setItem(
      PWA_STORAGE_KEYS.DISMISSED_UNTIL,
      (Date.now() + cooldownMs).toString()
    );
  } catch {
    // Ignore private browsing storage restrictions
  }
}

export function markPwaInstalled(win?: Window): void {
  if (typeof window === "undefined" && !win) return;
  const w = win || window;
  try {
    w.localStorage?.setItem(PWA_STORAGE_KEYS.INSTALLED, "true");
  } catch {
    // Ignore private browsing storage restrictions
  }
}

export function isMobileOrIos(win?: Window): { isMobile: boolean; isIos: boolean } {
  if (typeof window === "undefined" && !win) return { isMobile: false, isIos: false };
  const w = win || window;
  const ua = w.navigator?.userAgent || "";
  const isIos = /iPad|iPhone|iPod/.test(ua) && !(w as unknown as { MSStream?: unknown }).MSStream;
  const isMobile = (w.innerWidth ?? 1024) <= 768 || /Mobi|Android|iPhone|iPad/i.test(ua);
  return { isMobile, isIos };
}

export function isElectron(win?: Window): boolean {
  if (typeof window === "undefined" && !win) return false;
  const w = win || window;
  const ua = w.navigator?.userAgent || "";
  const hasElectronUa = /electron/i.test(ua);
  const hasElectronFlag = Boolean(
    (w as unknown as { __IS_ELECTRON__?: boolean }).__IS_ELECTRON__
  );
  return hasElectronUa || hasElectronFlag;
}

export function isAndroidNativeApp(win?: Window): boolean {
  if (typeof window === "undefined" && !win) return false;
  const w = win || window;
  const ua = w.navigator?.userAgent || "";
  const bridge = (w as unknown as { PlexiAndroid?: PlexiAndroidBridge }).PlexiAndroid;
  return Boolean(bridge?.isNativeApp) || /PlexiERP-Android/i.test(ua);
}

export function isAndroidDevice(win?: Window): boolean {
  if (typeof window === "undefined" && !win) return false;
  const w = win || window;
  const ua = w.navigator?.userAgent || "";
  return /Android/i.test(ua);
}

export async function resolveStableClientDeviceToken(win?: Window): Promise<string> {
  if (typeof window === "undefined" && !win) return "";
  const w = win || window;

  // 1. Native Android Kiosk APK hardware-bound ID
  const androidBridge = (w as unknown as { PlexiAndroid?: PlexiAndroidBridge }).PlexiAndroid;
  try {
    const androidId = androidBridge?.getDeviceId?.();
    if (androidId && androidId.length >= 12) return androidId;
  } catch {}

  // 2. Native Electron persistent hardware ID
  const electronBridge = (w as unknown as {
    electron?: { getDeviceInfo?: () => Promise<{ deviceId?: string }> };
  }).electron;
  try {
    const info = await electronBridge?.getDeviceInfo?.();
    if (info?.deviceId && info.deviceId.length >= 12) return info.deviceId;
  } catch {}

  // 3. Persistent browser localStorage ID
  try {
    const existing = w.localStorage?.getItem(PWA_STORAGE_KEYS.DEVICE_TOKEN);
    if (existing && existing.length >= 12) return existing;
    const generated =
      typeof w.crypto?.randomUUID === "function"
        ? w.crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    w.localStorage?.setItem(PWA_STORAGE_KEYS.DEVICE_TOKEN, generated);
    return generated;
  } catch {
    return "";
  }
}

export async function collectClientDeviceContext(win?: Window) {
  if (typeof window === "undefined" && !win) {
    return {
      deviceToken: "",
      runtimeHint: "BROWSER",
      screenWidth: 0,
      screenHeight: 0,
      platformHint: "",
      modelHint: "",
      appVersion: "",
    };
  }
  const w = win || window;
  const androidBridge = (w as unknown as { PlexiAndroid?: PlexiAndroidBridge }).PlexiAndroid;
  const electronBridge = (w as unknown as {
    electron?: {
      getVersion?: () => Promise<string>;
      getDeviceInfo?: () => Promise<{
        deviceId?: string;
        hostname?: string;
        platform?: string;
        appVersion?: string;
      }>;
    };
  }).electron;

  const inElectron = isElectron(w);
  const inAndroidApk = isAndroidNativeApp(w);
  const standalonePwa = !inElectron && !inAndroidApk && isPwaStandalone(w);

  const runtimeHint = inElectron
    ? "ELECTRON"
    : inAndroidApk
    ? "ANDROID_APK"
    : standalonePwa
    ? "PWA"
    : "BROWSER";

  let modelHint = "";
  let platformHint = "";
  let appVersion = "";

  if (inAndroidApk) {
    try {
      modelHint = androidBridge?.getDeviceModel?.() || "";
      appVersion = androidBridge?.getAppVersion?.() || "1.0.0";
      platformHint = "Android";
    } catch {}
  } else if (inElectron) {
    try {
      const info = await electronBridge?.getDeviceInfo?.();
      modelHint = info?.hostname || "";
      platformHint = info?.platform === "win32" ? "Windows" : info?.platform || "Desktop";
      appVersion = info?.appVersion || (await electronBridge?.getVersion?.()) || "";
    } catch {}
  }

  const deviceToken = await resolveStableClientDeviceToken(w);

  return {
    deviceToken,
    runtimeHint,
    screenWidth: w.screen?.width || w.innerWidth || 0,
    screenHeight: w.screen?.height || w.innerHeight || 0,
    platformHint,
    modelHint,
    appVersion,
  };
}
