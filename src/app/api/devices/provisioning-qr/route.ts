import crypto from "crypto";
import QRCode from "qrcode";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";

export const dynamic = "force-dynamic";

interface GitHubAsset {
  name?: string;
  size?: number;
  updated_at?: string;
  digest?: string;
  browser_download_url?: string;
}

async function resolveApkChecksumAndMeta() {
  const releaseApiUrl =
    process.env.ANDROID_APK_RELEASE_META_URL ||
    "https://api.github.com/repos/Flexicom-Industries-Pvt-Ltd/Plexi-ERP/releases/tags/v0.1.0";
  const downloadLocation =
    process.env.ANDROID_APK_DOWNLOAD_URL ||
    "https://plexi-erp-two.vercel.app/api/mobile/download";

  try {
    const ghRes = await fetch(releaseApiUrl, {
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json" },
    });
    if (ghRes.ok) {
      const releaseJson = await ghRes.json();
      const assets: GitHubAsset[] = Array.isArray(releaseJson?.assets)
        ? releaseJson.assets
        : [];
      const apkAsset = assets.find((a) => a?.name === "Plexi-ERP.apk");
      if (apkAsset?.digest && apkAsset.digest.startsWith("sha256:")) {
        const hex = apkAsset.digest.slice("sha256:".length).trim();
        const checksum = Buffer.from(hex, "hex").toString("base64url");
        return {
          checksum,
          sizeBytes: apkAsset.size || null,
          updatedAt: apkAsset.updated_at || null,
          downloadLocation,
        };
      }
    }
  } catch {
    // Fallback to direct download stream hash below
  }

  const upstream = await fetch(
    process.env.ANDROID_APK_RELEASE_URL ||
      "https://github.com/Flexicom-Industries-Pvt-Ltd/Plexi-ERP/releases/latest/download/Plexi-ERP.apk",
    { redirect: "follow", cache: "no-store" }
  );
  if (!upstream.ok) {
    throw new Error("Could not fetch Plexi-ERP.apk to compute provisioning checksum");
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  const checksum = crypto.createHash("sha256").update(buf).digest("base64url");
  return {
    checksum,
    sizeBytes: buf.length,
    updatedAt: null,
    downloadLocation,
  };
}

export async function GET() {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canRead" });
  if (!auth.ok) return auth.response;

  try {
    const meta = await resolveApkChecksumAndMeta();

    const provisioningPayload = {
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME":
        "com.flexicom.plexierp/.KioskAdminReceiver",
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION":
        meta.downloadLocation,
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM":
        meta.checksum,
      "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
      "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
    };

    const qrDataUrl = await QRCode.toDataURL(JSON.stringify(provisioningPayload), {
      width: 340,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#0f172a", light: "#ffffff" },
    });

    return apiSuccess({
      qrDataUrl,
      packageChecksum: meta.checksum,
      apkSizeBytes: meta.sizeBytes,
      apkUpdatedAt: meta.updatedAt,
      downloadUrl: meta.downloadLocation,
      adbCommand: "adb shell dpm set-device-owner com.flexicom.plexierp/.KioskAdminReceiver",
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to generate provisioning QR", 500);
  }
}
