import type {
  DeviceAccessStatus,
  DeviceClass,
  DeviceGovernanceConfig,
  DeviceRuntime,
} from "@/generated/prisma";
import { isSuperAdminRole } from "@/lib/rbac-utils";

export interface DeviceClassificationInput {
  userAgent?: string | null;
  runtimeHint?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  platformHint?: string | null;
  modelHint?: string | null;
}

export interface DeviceClassificationResult {
  deviceClass: DeviceClass;
  runtime: DeviceRuntime;
  platform: string;
  browserOrApp: string;
  suggestedName: string;
}

function parseBrowserName(ua: string): string {
  if (/PlexiERP-Desktop\/([^\s]+)/i.test(ua)) {
    const m = ua.match(/PlexiERP-Desktop\/([^\s]+)/i);
    return `PlexiERP Desktop ${m?.[1] || ""}`.trim();
  }
  if (/PlexiERP-Android\/([^\s]+)/i.test(ua)) {
    const m = ua.match(/PlexiERP-Android\/([^\s]+)/i);
    return `PlexiERP Android ${m?.[1] || ""}`.trim();
  }
  if (/Edg\//i.test(ua)) return "Edge";
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return "Safari";
  if (/Firefox\//i.test(ua)) return "Firefox";
  return "Web Client";
}

function parsePlatformName(ua: string, platformHint?: string | null): string {
  if (platformHint && platformHint.trim()) return platformHint.trim().slice(0, 60);
  if (/Windows/i.test(ua)) return "Windows";
  if (/Android/i.test(ua)) {
    const ver = ua.match(/Android\s+([0-9.]+)/i);
    return ver ? `Android ${ver[1]}` : "Android";
  }
  if (/iPad/i.test(ua)) return "iPadOS";
  if (/iPhone|iPod/i.test(ua)) return "iOS";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Unknown OS";
}

export function classifyDeviceFromRequest(
  input: DeviceClassificationInput
): DeviceClassificationResult {
  const ua = (input.userAgent || "").trim();
  const hint = (input.runtimeHint || "").trim().toUpperCase();

  let runtime: DeviceRuntime = "BROWSER";
  if (hint === "ELECTRON" || /PlexiERP-Desktop|Electron/i.test(ua)) {
    runtime = "ELECTRON";
  } else if (hint === "ANDROID_APK" || /PlexiERP-Android/i.test(ua)) {
    runtime = "ANDROID_APK";
  } else if (hint === "PWA") {
    runtime = "PWA";
  }

  const w = Number(input.screenWidth) || 0;
  const h = Number(input.screenHeight) || 0;
  const minDim = w > 0 && h > 0 ? Math.min(w, h) : 0;

  let deviceClass: DeviceClass = "PC";
  if (runtime === "ELECTRON") {
    deviceClass = "PC";
  } else if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) {
    deviceClass = "TABLET";
  } else if (/Android/i.test(ua)) {
    // Android tablets typically omit "Mobile" in UA or have shortest screen side >= 600dp
    if (!/Mobile/i.test(ua) || minDim >= 600) {
      deviceClass = "TABLET";
    } else {
      deviceClass = "PHONE";
    }
  } else if (/iPhone|iPod|Mobi/i.test(ua)) {
    deviceClass = "PHONE";
  } else if (minDim > 0 && minDim < 600) {
    deviceClass = "PHONE";
  } else {
    deviceClass = "PC";
  }

  const platform = parsePlatformName(ua, input.platformHint);
  const browserOrApp = parseBrowserName(ua);
  const model = (input.modelHint || "").trim().slice(0, 48);

  const classLabel =
    deviceClass === "PC" ? "PC" : deviceClass === "TABLET" ? "Tablet" : "Phone";
  const suffix =
    model ||
    (runtime === "ELECTRON"
      ? "Electron"
      : runtime === "ANDROID_APK"
      ? "Plexi APK"
      : runtime === "PWA"
      ? "PWA"
      : browserOrApp);

  const suggestedName = `${platform} ${classLabel} (${suffix})`;

  return {
    deviceClass,
    runtime,
    platform,
    browserOrApp,
    suggestedName,
  };
}

export function resolveInitialAccessStatus(opts: {
  deviceClass: DeviceClass;
  userRole?: string | null;
  config: Pick<
    DeviceGovernanceConfig,
    "requireApprovalForPhones" | "requireApprovalForTablets" | "requireApprovalForPcs"
  >;
}): DeviceAccessStatus {
  if (isSuperAdminRole(opts.userRole)) {
    return "APPROVED";
  }
  if (opts.deviceClass === "PHONE" && opts.config.requireApprovalForPhones) {
    return "PENDING";
  }
  if (opts.deviceClass === "TABLET" && opts.config.requireApprovalForTablets) {
    return "PENDING";
  }
  if (opts.deviceClass === "PC" && opts.config.requireApprovalForPcs) {
    return "PENDING";
  }
  return "APPROVED";
}
