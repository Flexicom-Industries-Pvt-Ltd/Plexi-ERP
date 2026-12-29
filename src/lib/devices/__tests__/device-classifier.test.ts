import { describe, it, expect } from "vitest";
import {
  classifyDeviceFromRequest,
  resolveInitialAccessStatus,
} from "../device-classifier";

describe("device-classifier", () => {
  it("classifies Electron desktop shells as PC + ELECTRON", () => {
    const res = classifyDeviceFromRequest({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/132.0.0.0 Electron/34.2.0 Safari/537.36 PlexiERP-Desktop/0.1.0",
      screenWidth: 1920,
      screenHeight: 1080,
    });
    expect(res.deviceClass).toBe("PC");
    expect(res.runtime).toBe("ELECTRON");
    expect(res.platform).toBe("Windows");
  });

  it("classifies Android APK phone as PHONE + ANDROID_APK", () => {
    const res = classifyDeviceFromRequest({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; SM-A546E Mobile) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36 PlexiERP-Android/1.0",
      runtimeHint: "ANDROID_APK",
      screenWidth: 412,
      screenHeight: 915,
      modelHint: "SM-A546E",
    });
    expect(res.deviceClass).toBe("PHONE");
    expect(res.runtime).toBe("ANDROID_APK");
    expect(res.suggestedName).toContain("SM-A546E");
  });

  it("classifies Android tablet (no Mobile token or >=600 shortest side) as TABLET", () => {
    const res = classifyDeviceFromRequest({
      userAgent:
        "Mozilla/5.0 (Linux; Android 13; SM-X210) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 PlexiERP-Android/1.0",
      runtimeHint: "ANDROID_APK",
      screenWidth: 1280,
      screenHeight: 800,
    });
    expect(res.deviceClass).toBe("TABLET");
    expect(res.runtime).toBe("ANDROID_APK");
  });

  it("classifies iPad as TABLET", () => {
    const res = classifyDeviceFromRequest({
      userAgent:
        "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1",
      screenWidth: 820,
      screenHeight: 1180,
    });
    expect(res.deviceClass).toBe("TABLET");
  });

  it("requires approval for non-superadmin phones when policy enabled, auto-approves superadmin & tablets", () => {
    const cfg = {
      requireApprovalForPhones: true,
      requireApprovalForTablets: false,
      requireApprovalForPcs: false,
    };

    expect(
      resolveInitialAccessStatus({
        deviceClass: "PHONE",
        userRole: "Loom Plant",
        config: cfg,
      })
    ).toBe("PENDING");

    expect(
      resolveInitialAccessStatus({
        deviceClass: "PHONE",
        userRole: "superadmin",
        config: cfg,
      })
    ).toBe("APPROVED");

    expect(
      resolveInitialAccessStatus({
        deviceClass: "TABLET",
        userRole: "Loom Plant",
        config: cfg,
      })
    ).toBe("APPROVED");
  });
});
