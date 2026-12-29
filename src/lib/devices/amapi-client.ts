import crypto from "crypto";
import fs from "fs";
import path from "path";

const AMAPI_BASE = "https://androidmanagement.googleapis.com/v1";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const AMAPI_SCOPE = "https://www.googleapis.com/auth/androidmanagement";

export interface AmapiServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface AmapiDeviceSummary {
  name: string;
  enrollmentTokenData?: string;
  enrollmentTime?: string;
  lastPolicySyncTime?: string;
  lastStatusReportTime?: string;
  policyName?: string;
  appliedPolicyName?: string;
  state?: string;
  hardwareInfo?: {
    brand?: string;
    manufacturer?: string;
    model?: string;
    serialNumber?: string;
    hardware?: string;
  };
  softwareInfo?: {
    androidVersion?: string;
    androidBuildNumber?: string;
    securityPatchLevel?: string;
  };
}

let cachedToken: { cacheKey: string; token: string; expiresAtMs: number } | null = null;

function getEncryptionKey(): Buffer {
  const secret =
    process.env.AMAPI_ENCRYPTION_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.DATABASE_URL ||
    "plexi-erp-default-local-amapi-key";
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptAmapiSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptAmapiSecret(sealed: string): string {
  const parts = (sealed || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid sealed AMAPI credential format");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivB64, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return dec.toString("utf8");
}

export function parseAmapiServiceAccountJson(rawJson: string): AmapiServiceAccount {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson.trim());
  } catch {
    throw new Error("Service Account file must be valid JSON");
  }
  if (
    !parsed ||
    typeof parsed.project_id !== "string" ||
    !parsed.project_id.trim() ||
    typeof parsed.client_email !== "string" ||
    !parsed.client_email.includes("@") ||
    typeof parsed.private_key !== "string" ||
    !parsed.private_key.includes("BEGIN PRIVATE KEY")
  ) {
    throw new Error(
      "Service Account JSON is missing project_id, client_email, or private_key"
    );
  }
  return {
    project_id: parsed.project_id.trim(),
    client_email: parsed.client_email.trim(),
    private_key: parsed.private_key.replace(/\\n/g, "\n"),
    token_uri: typeof parsed.token_uri === "string" ? parsed.token_uri : GOOGLE_TOKEN_URL,
  };
}

export function resolveAmapiCredentials(
  config?: { amapiServiceAccountEnc?: string | null } | null
): { creds: AmapiServiceAccount; source: "env" | "db" } | null {
  if (process.env.AMAPI_SERVICE_ACCOUNT_JSON?.trim()) {
    return {
      creds: parseAmapiServiceAccountJson(process.env.AMAPI_SERVICE_ACCOUNT_JSON),
      source: "env",
    };
  }
  if (
    process.env.AMAPI_CLIENT_EMAIL?.trim() &&
    process.env.AMAPI_PRIVATE_KEY?.trim() &&
    process.env.AMAPI_PROJECT_ID?.trim()
  ) {
    return {
      creds: parseAmapiServiceAccountJson(
        JSON.stringify({
          project_id: process.env.AMAPI_PROJECT_ID,
          client_email: process.env.AMAPI_CLIENT_EMAIL,
          private_key: process.env.AMAPI_PRIVATE_KEY,
        })
      ),
      source: "env",
    };
  }
  if (config?.amapiServiceAccountEnc) {
    const raw = decryptAmapiSecret(config.amapiServiceAccountEnc);
    return {
      creds: parseAmapiServiceAccountJson(raw),
      source: "db",
    };
  }
  return null;
}

function base64UrlJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

export async function getAmapiAccessToken(creds: AmapiServiceAccount): Promise<string> {
  const cacheKey = `${creds.project_id}:${creds.client_email}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAtMs > Date.now() + 60_000) {
    return cachedToken.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const claim = base64UrlJson({
    iss: creds.client_email,
    scope: AMAPI_SCOPE,
    aud: creds.token_uri || GOOGLE_TOKEN_URL,
    exp: nowSec + 3600,
    iat: nowSec,
  });
  const unsignedJwt = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  const signature = signer.sign(creds.private_key).toString("base64url");
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenRes = await fetch(creds.token_uri || GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });

  const tokenJson: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(
      tokenJson?.error_description ||
        tokenJson?.error ||
        `Google OAuth token exchange failed (${tokenRes.status})`
    );
  }

  const expiresInSec = Number(tokenJson.expires_in) || 3500;
  cachedToken = {
    cacheKey,
    token: tokenJson.access_token,
    expiresAtMs: Date.now() + expiresInSec * 1000,
  };
  return tokenJson.access_token;
}

async function amapiFetch<T = any>(
  creds: AmapiServiceAccount,
  apiPath: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getAmapiAccessToken(creds);
  const url = apiPath.startsWith("http") ? apiPath : `${AMAPI_BASE}${apiPath}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    cache: "no-store",
  });

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }

  if (!res.ok) {
    const errMsg =
      json?.error?.message || json?.message || `Android Management API error (${res.status})`;
    throw new Error(errMsg);
  }
  return json as T;
}

export async function createAmapiSignupUrl(
  creds: AmapiServiceAccount,
  callbackUrl: string,
  adminEmail?: string
): Promise<{ name: string; url: string }> {
  const qs = new URLSearchParams({
    projectId: creds.project_id,
    callbackUrl,
  });
  if (adminEmail?.trim()) {
    qs.set("adminEmail", adminEmail.trim());
  }
  return amapiFetch<{ name: string; url: string }>(creds, `/signupUrls?${qs.toString()}`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function createAmapiEnterprise(
  creds: AmapiServiceAccount,
  signupUrlName: string,
  enterpriseToken: string,
  displayName = "Flexicom Plexi ERP"
): Promise<{ name: string; enterpriseDisplayName?: string }> {
  const qs = new URLSearchParams({
    projectId: creds.project_id,
    signupUrlName,
    enterpriseToken,
  });
  return amapiFetch(creds, `/enterprises?${qs.toString()}`, {
    method: "POST",
    body: JSON.stringify({ enterpriseDisplayName: displayName }),
  });
}

export async function listAmapiEnterprises(
  creds: AmapiServiceAccount
): Promise<Array<{ name: string; enterpriseDisplayName?: string }>> {
  const qs = new URLSearchParams({ projectId: creds.project_id });
  const res = await amapiFetch<{ enterprises?: Array<{ name: string; enterpriseDisplayName?: string }> }>(
    creds,
    `/enterprises?${qs.toString()}`,
    { method: "GET" }
  );
  return Array.isArray(res?.enterprises) ? res.enterprises : [];
}

function readDefaultWebAppIconBase64Url(): string | null {
  try {
    const iconPath = path.join(process.cwd(), "public", "icon-512x512.png");
    if (fs.existsSync(iconPath)) {
      return fs.readFileSync(iconPath).toString("base64url");
    }
  } catch {
    // Ignore optional icon read failure
  }
  return null;
}

export async function createOrGetPlexiWebApp(
  creds: AmapiServiceAccount,
  enterpriseName: string,
  startUrl: string,
  existingWebAppName?: string | null
): Promise<{ name: string; packageName: string }> {
  const extractPkg = (webAppName: string) => {
    const id = webAppName.split("/").pop() || "";
    return id.startsWith("com.google.enterprise.webapp.")
      ? id
      : `com.google.enterprise.webapp.${id}`;
  };

  if (existingWebAppName) {
    try {
      const existing = await amapiFetch<{ name: string }>(creds, `/${existingWebAppName}`, {
        method: "GET",
      });
      if (existing?.name) {
        return { name: existing.name, packageName: extractPkg(existing.name) };
      }
    } catch {
      // Recreate if missing
    }
  }

  const iconData = readDefaultWebAppIconBase64Url();
  let created: { name: string };
  try {
    created = await amapiFetch<{ name: string }>(creds, `/${enterpriseName}/webApps`, {
      method: "POST",
      body: JSON.stringify({
        title: "Plexi ERP",
        startUrl,
        displayMode: "FULL_SCREEN",
        ...(iconData ? { icons: [{ imageData: iconData }] } : {}),
      }),
    });
  } catch (err) {
    if (!iconData) throw err;
    // Retry without icon if Google rejects icon format/size
    created = await amapiFetch<{ name: string }>(creds, `/${enterpriseName}/webApps`, {
      method: "POST",
      body: JSON.stringify({
        title: "Plexi ERP",
        startUrl,
        displayMode: "FULL_SCREEN",
      }),
    });
  }

  return {
    name: created.name,
    packageName: extractPkg(created.name),
  };
}

export function buildLockedKioskPolicy(webAppPackage: string) {
  return {
    applications: [
      {
        packageName: "com.android.chrome",
        installType: "FORCE_INSTALLED",
        defaultPermissionPolicy: "GRANT",
      },
      {
        packageName: webAppPackage,
        installType: "KIOSK",
        defaultPermissionPolicy: "GRANT",
      },
    ],
    kioskCustomLauncherEnabled: false,
    kioskCustomization: {
      statusBar: "NOTIFICATIONS_AND_SYSTEM_INFO_DISABLED",
      systemNavigation: "NAVIGATION_DISABLED",
      deviceSettings: "SETTINGS_ACCESS_BLOCKED",
      powerButtonActions: "POWER_BUTTON_AVAILABLE",
      systemErrorWarnings: "ERROR_AND_WARNINGS_MUTED",
    },
    safeBootDisabled: true,
    factoryResetDisabled: true,
    keyguardDisabled: true,
    mountPhysicalMediaDisabled: true,
    usbFileTransferDisabled: true,
    screenCaptureDisabled: false,
    cameraAccess: "CAMERA_ACCESS_USER_CHOICE",
    playStoreMode: "WHITELIST",
  };
}

export function buildUnlockedKioskPolicy(webAppPackage: string) {
  return {
    applications: [
      {
        packageName: "com.android.chrome",
        installType: "FORCE_INSTALLED",
        defaultPermissionPolicy: "GRANT",
      },
      {
        packageName: webAppPackage,
        installType: "FORCE_INSTALLED",
        defaultPermissionPolicy: "GRANT",
      },
    ],
    kioskCustomLauncherEnabled: false,
    safeBootDisabled: false,
    factoryResetDisabled: false,
    keyguardDisabled: false,
    mountPhysicalMediaDisabled: false,
    usbFileTransferDisabled: false,
    playStoreMode: "WHITELIST",
  };
}

export async function syncPlexiAmapiPolicies(
  creds: AmapiServiceAccount,
  enterpriseName: string,
  webAppPackage: string,
  lockedPolicyId = "plexi_kiosk_locked",
  unlockedPolicyId = "plexi_kiosk_unlocked"
) {
  const [lockedPolicy, unlockedPolicy] = await Promise.all([
    amapiFetch(creds, `/${enterpriseName}/policies/${lockedPolicyId}`, {
      method: "PATCH",
      body: JSON.stringify(buildLockedKioskPolicy(webAppPackage)),
    }),
    amapiFetch(creds, `/${enterpriseName}/policies/${unlockedPolicyId}`, {
      method: "PATCH",
      body: JSON.stringify(buildUnlockedKioskPolicy(webAppPackage)),
    }),
  ]);
  return { lockedPolicy, unlockedPolicy };
}

export async function createAmapiEnrollmentToken(
  creds: AmapiServiceAccount,
  enterpriseName: string,
  policyId = "plexi_kiosk_locked"
): Promise<{
  name: string;
  value: string;
  qrCode: string;
  expirationTimestamp: string;
}> {
  return amapiFetch(creds, `/${enterpriseName}/enrollmentTokens`, {
    method: "POST",
    body: JSON.stringify({
      policyName: `${enterpriseName}/policies/${policyId}`,
      duration: "2592000s",
      oneTimeOnly: false,
      allowPersonalUsage: "PERSONAL_USAGE_DISALLOWED",
    }),
  });
}

export async function listAmapiDevices(
  creds: AmapiServiceAccount,
  enterpriseName: string
): Promise<AmapiDeviceSummary[]> {
  const res = await amapiFetch<{ devices?: AmapiDeviceSummary[] }>(
    creds,
    `/${enterpriseName}/devices?pageSize=100`,
    { method: "GET" }
  );
  return Array.isArray(res?.devices) ? res.devices : [];
}

export async function patchAmapiDevicePolicy(
  creds: AmapiServiceAccount,
  deviceName: string,
  enterpriseName: string,
  locked: boolean,
  lockedPolicyId = "plexi_kiosk_locked",
  unlockedPolicyId = "plexi_kiosk_unlocked"
) {
  const targetPolicyId = locked ? lockedPolicyId : unlockedPolicyId;
  return amapiFetch(creds, `/${deviceName}?updateMask=policyName`, {
    method: "PATCH",
    body: JSON.stringify({
      policyName: `${enterpriseName}/policies/${targetPolicyId}`,
    }),
  });
}

export async function issueAmapiDeviceCommand(
  creds: AmapiServiceAccount,
  deviceName: string,
  type: "REBOOT" | "RELINQUISH_OWNERSHIP"
) {
  return amapiFetch(creds, `/${deviceName}:issueCommand`, {
    method: "POST",
    body: JSON.stringify({ type }),
  });
}
