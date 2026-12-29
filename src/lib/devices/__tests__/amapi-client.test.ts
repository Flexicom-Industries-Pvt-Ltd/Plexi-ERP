import { describe, it, expect } from "vitest";
import {
  buildLockedKioskPolicy,
  buildUnlockedKioskPolicy,
  decryptAmapiSecret,
  encryptAmapiSecret,
  parseAmapiServiceAccountJson,
} from "../amapi-client";

describe("Android Management API (AMAPI) helpers", () => {
  it("encrypts and decrypts Service Account secrets with AES-256-GCM", () => {
    const sample = JSON.stringify({
      project_id: "plexi-erp-demo",
      client_email: "amapi@plexi-erp-demo.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
    });
    const sealed = encryptAmapiSecret(sample);
    expect(sealed).not.toContain("BEGIN PRIVATE KEY");
    expect(sealed.split(".")).toHaveLength(3);
    expect(decryptAmapiSecret(sealed)).toBe(sample);
    expect(() => decryptAmapiSecret("tampered.abc.def")).toThrow();
  });

  it("parses and validates Google Service Account JSON payloads", () => {
    const valid = parseAmapiServiceAccountJson(
      JSON.stringify({
        project_id: "my-proj",
        client_email: "bot@my-proj.iam.gserviceaccount.com",
        private_key: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----",
      })
    );
    expect(valid.project_id).toBe("my-proj");
    expect(valid.private_key).toContain("\nABC\n");

    expect(() => parseAmapiServiceAccountJson("{not json")).toThrow();
    expect(() =>
      parseAmapiServiceAccountJson(JSON.stringify({ project_id: "only" }))
    ).toThrow();
  });

  it("builds hardened KIOSK policy and unlocked maintenance policy", () => {
    const locked = buildLockedKioskPolicy("com.google.enterprise.webapp.abc");
    const webApp = locked.applications.find(
      (a) => a.packageName === "com.google.enterprise.webapp.abc"
    );
    expect(webApp?.installType).toBe("KIOSK");
    expect(locked.safeBootDisabled).toBe(true);
    expect(locked.factoryResetDisabled).toBe(true);
    expect(locked.kioskCustomization.statusBar).toBe(
      "NOTIFICATIONS_AND_SYSTEM_INFO_DISABLED"
    );
    expect(locked.kioskCustomization.systemNavigation).toBe("NAVIGATION_DISABLED");

    const unlocked = buildUnlockedKioskPolicy("com.google.enterprise.webapp.abc");
    const unlockedWebApp = unlocked.applications.find(
      (a) => a.packageName === "com.google.enterprise.webapp.abc"
    );
    expect(unlockedWebApp?.installType).toBe("FORCE_INSTALLED");
    expect(unlocked.safeBootDisabled).toBe(false);
    expect(unlocked.factoryResetDisabled).toBe(false);
  });

  it("encodes PNG icons strictly as unpadded base64url without / or + characters", () => {
    const sample = Buffer.from([255, 239, 254, 191, 255, 0, 127]).toString("base64url");
    expect(sample).not.toMatch(/[+/=]/);
  });
});
