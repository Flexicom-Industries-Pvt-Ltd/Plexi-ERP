import {
  TimeWatchPunchRecord,
  TimeWatchPunchResponse,
  TimeWatchDeviceRecord,
  TimeWatchDeviceResponse,
  TimeWatchUserRecord,
  TimeWatchCommandRecord,
  TimeWatchApiResponse,
  NormalizedPunch,
} from "./timewatch-types";
import { makeIstDate } from "./ist-time";

const DEFAULT_TIMEWATCH_URL =
  process.env.TIMEWATCH_API_URL || "http://192.168.1.66:8001/TimeWatchAPI";
const DEFAULT_TIMEWATCH_KEY =
  process.env.TIMEWATCH_API_KEY || "";

/**
 * Normalizes TimeWatch / iAS direction flags (`"0"`, `"I"`, `"IN"`, `"1"`, `"O"`, `"OUT"`).
 */
export function normalizePunchDirection(rawMode?: string | null): "IN" | "OUT" | "AUTO" {
  const normalized = String(rawMode ?? "").trim().toUpperCase();
  if (normalized === "0" || normalized === "I" || normalized === "IN") {
    return "IN";
  }
  if (normalized === "1" || normalized === "O" || normalized === "OUT") {
    return "OUT";
  }
  return "AUTO";
}

/**
 * Normalizes TimeWatch iDMS & iAS date strings into UTC Date objects,
 * treating timezone-less strings as IST (`+05:30`) regardless of server `TZ`.
 */
export function parseTimeWatchTimestamp(raw: string): Date {
  if (!raw) return new Date(NaN);
  const trimmed = raw.trim();

  // Explicit timezone offset (e.g. "2026-10-30T08:00:00+05:30" or "...Z")
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? new Date(NaN) : d;
  }

  // ISO / SQL datetime without offset: "YYYY-MM-DDTHH:mm[:ss]" or "YYYY-MM-DD HH:mm[:ss]"
  const ymdMatch = trimmed.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?)?$/
  );
  if (ymdMatch) {
    return makeIstDate(
      Number(ymdMatch[1]),
      Number(ymdMatch[2]),
      Number(ymdMatch[3]),
      Number(ymdMatch[4] ?? 0),
      Number(ymdMatch[5] ?? 0),
      Number(ymdMatch[6] ?? 0)
    );
  }

  // Indian / Access DB format: "DD/MM/YYYY HH:mm[:ss]" or "DD-MM-YYYY HH:mm[:ss]"
  const dmyMatch = trimmed.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (dmyMatch) {
    return makeIstDate(
      Number(dmyMatch[3]),
      Number(dmyMatch[2]),
      Number(dmyMatch[1]),
      Number(dmyMatch[4] ?? 0),
      Number(dmyMatch[5] ?? 0),
      Number(dmyMatch[6] ?? 0)
    );
  }

  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? new Date(NaN) : d;
}

/**
 * TimeWatch iDMS Client
 */
export class TimeWatchClient {
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl?: string, apiKey?: string) {
    this.baseUrl = (baseUrl || DEFAULT_TIMEWATCH_URL).replace(/\/$/, "");
    this.apiKey = apiKey || DEFAULT_TIMEWATCH_KEY;
  }

  /**
   * Fetch Punch Attendance Data (GetPunchData)
   */
  async getPunchData(params: {
    fromDate: string;
    toDate: string;
    deviceId?: string;
    userId?: string;
  }): Promise<{ success: boolean; data: NormalizedPunch[]; isMock: boolean; message: string }> {
    const endpoint = `${this.baseUrl}/GetPunchData`;
    const payload = {
      FromDate: params.fromDate,
      ToDate: params.toDate,
      DeviceID: params.deviceId || "",
      UserID: params.userId || "",
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500); // 3.5s timeout

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const json: TimeWatchPunchResponse = await res.json();
        if (json.Success && Array.isArray(json.Data)) {
          const normalized = json.Data.map((rec) => this.normalizePunch(rec, "API_POLL"));
          return {
            success: true,
            data: normalized,
            isMock: false,
            message: json.Message || "Data fetched successfully from TimeWatch",
          };
        }
      }
    } catch {
      // Unreachable (e.g. factory LAN not routed to current environment)
    }

    // Strictly fail closed in production - never return fake/simulated punches regardless of flags
    if (process.env.NODE_ENV === "production" || (process.env.NODE_ENV !== "test" && process.env.ENABLE_BIOMETRIC_SIMULATOR !== "true")) {
      return {
        success: false,
        data: [],
        isMock: false,
        message: "TimeWatch live device offline or unreachable. Live sync paused.",
      };
    }

    // Fallback to factory realistic simulator for explicit isolated test environments
    const mockPunches = this.getFactoryMockPunches(params.fromDate, params.toDate);
    return {
      success: true,
      data: mockPunches,
      isMock: true,
      message: "TimeWatch live device offline; returned simulated factory punches.",
    };
  }

  /**
   * Fetch Biometric Device List (GetDeviceList)
   */
  async getDeviceList(serialNumber?: string): Promise<{
    success: boolean;
    devices: TimeWatchDeviceRecord[];
    isMock: boolean;
  }> {
    const endpoint = `${this.baseUrl}/GetDeviceList`;
    const payload = {
      SerialNumber: serialNumber || "",
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const json: TimeWatchDeviceResponse = await res.json();
        if (json.Success && Array.isArray(json.Data)) {
          return { success: true, devices: json.Data, isMock: false };
        }
      }
    } catch {
      // Offline fallback
    }

    // Strictly fail closed in production - never return simulated devices as online regardless of flags
    if (process.env.NODE_ENV === "production" || (process.env.NODE_ENV !== "test" && process.env.ENABLE_BIOMETRIC_SIMULATOR !== "true")) {
      return {
        success: false,
        devices: [],
        isMock: false,
      };
    }

    return {
      success: true,
      devices: [
        {
          DeviceID: 1,
          SerialNumber: "TW6000PW02240232",
          DeviceName: "IKOLAHA FACTORY - Gate 1",
          DeviceIP: "117.243.207.179",
          LastConnected: new Date().toISOString(),
          LastLog: new Date().toISOString(),
          UserCount: 68,
          FaceCount: 68,
          FingerCount: 0,
          Status: "Online",
        },
        {
          DeviceID: 2,
          SerialNumber: "TW6000PW02240183",
          DeviceName: "IKOLAHA FACTORY - Loom Shed",
          DeviceIP: "117.243.207.180",
          LastConnected: new Date().toISOString(),
          LastLog: new Date().toISOString(),
          UserCount: 68,
          FaceCount: 68,
          FingerCount: 0,
          Status: "Online",
        },
      ],
      isMock: true,
    };
  }

  /**
   * Shared POST helper for TimeWatch iDMS command/query endpoints.
   */
  private async postJson<T>(
    action: string,
    payload: Record<string, unknown>,
    timeoutMs = 5000
  ): Promise<{ ok: boolean; success: boolean; message: string; data: T | null; reachable: boolean }> {
    const endpoint = `${this.baseUrl}/${action}`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const json = (await res.json().catch(() => null)) as TimeWatchApiResponse<T> | null;
      return {
        ok: res.ok && Boolean(json?.Success),
        success: Boolean(json?.Success),
        message: json?.Message || (res.ok ? "Success" : `HTTP ${res.status}`),
        data: (json?.Data ?? null) as T | null,
        reachable: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        success: false,
        message: err?.message || "TimeWatch server unreachable",
        data: null,
        reachable: false,
      };
    }
  }

  /**
   * Fetch User Details (GetUserDetails) - at least one of UserID or DeviceID is required.
   */
  async getUserDetails(params: { userId?: string; deviceId?: string }) {
    return this.postJson<TimeWatchUserRecord[]>("GetUserDetails", {
      UserID: params.userId?.trim() || "",
      DeviceID: params.deviceId?.trim() || "",
    });
  }

  /**
   * Enroll or update a user on a device (AddUser).
   */
  async addUser(params: {
    userId: string;
    name: string;
    deviceId: string;
    accesstimeFrom?: string;
    accesstimeTo?: string;
    card?: string;
    faceTemplate?: string;
  }) {
    return this.postJson("AddUser", {
      UserID: params.userId.trim(),
      Name: params.name.trim(),
      DeviceID: params.deviceId.trim(),
      ...(params.accesstimeFrom ? { AccesstimeFrom: params.accesstimeFrom } : {}),
      ...(params.accesstimeTo ? { AccesstimeTo: params.accesstimeTo } : {}),
      ...(params.card ? { Card: params.card.trim() } : {}),
      ...(params.faceTemplate ? { FaceTemplate: params.faceTemplate } : {}),
    });
  }

  /**
   * Remove a user from a device (DeleteUser).
   */
  async deleteUser(params: { userId: string; deviceId: string }) {
    return this.postJson("DeleteUser", {
      UserID: params.userId.trim(),
      DeviceID: params.deviceId.trim(),
    });
  }

  /**
   * Fetch face image of a user from a device (GetUserImage).
   * Tries POST JSON first (ASP.NET Web API 2 default), then falls back to GET with Content-Type: application/json.
   */
  async getUserImage(params: { deviceId: string; userId: string }) {
    const deviceId = params.deviceId.trim();
    const userId = params.userId.trim();

    const parseImageResponse = async (res: Response) => {
      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.startsWith("image/")) {
        const buf = Buffer.from(await res.arrayBuffer());
        const mime = contentType.split(";")[0].trim();
        return {
          ok: true,
          success: true,
          message: "Image fetched successfully",
          data: { imageDataUrl: `data:${mime};base64,${buf.toString("base64")}` },
          reachable: true,
        };
      }

      const json = (await res.json().catch(() => null)) as TimeWatchApiResponse<any> | null;
      const rawB64 =
        typeof json?.Data === "string"
          ? json.Data
          : json?.Data?.imageDataUrl || json?.Data?.Image || json?.Data?.Base64 || json?.Data?.Photo || null;
      if (res.ok && json?.Success && typeof rawB64 === "string" && rawB64.trim()) {
        const imageDataUrl = rawB64.trim().startsWith("data:image/")
          ? rawB64.trim()
          : `data:image/jpeg;base64,${rawB64.trim()}`;
        return {
          ok: true,
          success: true,
          message: json.Message || "Image fetched successfully",
          data: { imageDataUrl },
          reachable: true,
        };
      }

      return {
        ok: res.ok && Boolean(json?.Success),
        success: Boolean(json?.Success),
        message: json?.Message || (res.ok ? "Fetched" : `HTTP ${res.status}`),
        data: json?.Data ?? null,
        reachable: true,
      };
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      let res = await fetch(`${this.baseUrl}/GetUserImage`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.apiKey,
        },
        body: JSON.stringify({ DeviceID: deviceId, UserID: userId }),
        signal: controller.signal,
      });
      if ([400, 404, 405, 415].includes(res.status)) {
        const qs = new URLSearchParams({ DeviceID: deviceId, UserID: userId }).toString();
        res = await fetch(`${this.baseUrl}/GetUserImage?${qs}`, {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            "X-Api-Key": this.apiKey,
          },
          signal: controller.signal,
        });
      }
      clearTimeout(timeoutId);
      return await parseImageResponse(res);
    } catch (err: any) {
      return {
        ok: false,
        success: false,
        message: err?.message || "TimeWatch server unreachable",
        data: null,
        reachable: false,
      };
    }
  }

  /**
   * Sync server time to one or more devices (SyncTime).
   */
  async syncTime(deviceList: string[]) {
    return this.postJson("SyncTime", {
      DeviceList: deviceList.map((d) => d.trim()).filter(Boolean),
    });
  }

  /**
   * Trigger historical log pull from devices into iDMS (PullLogs).
   */
  async pullLogs(params: { deviceList: string[]; fromDate: string; toDate: string }) {
    return this.postJson("PullLogs", {
      DeviceList: params.deviceList.map((d) => d.trim()).filter(Boolean),
      FromDate: params.fromDate.trim(),
      ToDate: params.toDate.trim(),
    });
  }

  /**
   * Inspect pending or executed device commands in iDMS (GetCommands).
   */
  async getCommands(params: { executed: "True" | "False"; transferToDevice?: string }) {
    return this.postJson<TimeWatchCommandRecord[]>("GetCommands", {
      Executed: params.executed,
      ...(params.transferToDevice ? { TransferToDevice: params.transferToDevice.trim() } : {}),
    });
  }

  /**
   * Helper to normalize raw TimeWatch punch
   */
  normalizePunch(
    rec: TimeWatchPunchRecord,
    source: NormalizedPunch["source"] = "API_REALTIME"
  ): NormalizedPunch {
    const direction = normalizePunchDirection(rec.InOutMode);

    return {
      employeeCode: String(rec.UserID || "").trim(),
      punchTime: parseTimeWatchTimestamp(rec.PunchTime),
      direction,
      verifyMode: rec.VerifyMode || "Face",
      deviceSerial: rec.DeviceID || "TW6000PW02240232",
      deviceName: rec.DeviceName || "IKOLAHA FACTORY",
      source,
      rawPayload: rec,
    };
  }

  /**
   * Generates realistic simulated factory punches for test environments
   */
  private getFactoryMockPunches(fromDate: string, _toDate: string): NormalizedPunch[] {
    const sampleEmployees = [
      { code: "369839", name: "Ramesh Sharma", dept: "LOOM" },
      { code: "F100523", name: "Ajitesh Singh", dept: "TAPE_PLANT" },
      { code: "9004", name: "Suraj Verma", dept: "LAMINATION" },
      { code: "G109608", name: "Manoj Kumar", dept: "PRINTING" },
      { code: "OP-LM-01", name: "Dinesh Patel", dept: "LOOM" },
      { code: "OP-LM-02", name: "Mukesh Yadav", dept: "LOOM" },
      { code: "SUP-01", name: "Harish Rawat", dept: "LOOM" },
      { code: "SEC-01", name: "Baldev Singh", dept: "SECURITY" },
    ];

    const results: NormalizedPunch[] = [];
    const targetDate = fromDate || new Date().toISOString().split("T")[0];

    sampleEmployees.forEach((emp, idx) => {
      // Shift A morning punch (around 07:45 - 08:10 AM)
      const inMinutes = 45 + (idx * 3) % 25; // 07:45 to 08:10
      const inTime = new Date(`${targetDate}T07:${String(inMinutes).padStart(2, "0")}:00+05:30`);
      
      results.push({
        employeeCode: emp.code,
        employeeName: emp.name,
        punchTime: inTime,
        direction: "IN",
        verifyMode: idx % 2 === 0 ? "Face" : "Finger",
        deviceSerial: "TW6000PW02240232",
        deviceName: "IKOLAHA FACTORY - Gate 1",
        source: "API_REALTIME",
        rawPayload: { simulated: true, emp },
      });

      // Shift A evening punch (around 20:05 - 20:20 PM)
      const outMinutes = 5 + (idx * 2) % 15;
      const outTime = new Date(`${targetDate}T20:${String(outMinutes).padStart(2, "0")}:00+05:30`);
      results.push({
        employeeCode: emp.code,
        employeeName: emp.name,
        punchTime: outTime,
        direction: "OUT",
        verifyMode: "Face",
        deviceSerial: "TW6000PW02240232",
        deviceName: "IKOLAHA FACTORY - Gate 1",
        source: "API_REALTIME",
        rawPayload: { simulated: true, emp },
      });
    });

    return results;
  }
}

export const timewatchClient = new TimeWatchClient();
