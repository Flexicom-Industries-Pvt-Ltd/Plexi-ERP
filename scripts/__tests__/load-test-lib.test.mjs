import { describe, expect, it } from "vitest";
import {
  computeLatencyStats,
  extractVercelRegion,
  getDefaultRoutes,
  MAX_CONCURRENCY,
  MAX_ITERATIONS,
  mergeCookieJar,
  parseLoadTestArgs,
  serializeCookieJar,
} from "../load-test-lib.mjs";

describe("load-test-lib", () => {
  describe("mergeCookieJar & serializeCookieJar", () => {
    it("merges Set-Cookie headers, orders NextAuth chunks numerically, and drops expired cookies", () => {
      let jar = new Map();
      jar = mergeCookieJar(jar, [
        "__Secure-authjs.session-token.1=part1; Path=/; HttpOnly; Secure",
        "__Host-authjs.csrf-token=csrf123; Path=/; HttpOnly",
        "__Secure-authjs.session-token.0=part0; Path=/; HttpOnly; Secure",
        "__Secure-authjs.session-token.10=part10; Path=/; HttpOnly; Secure",
        "stale=gone; Max-Age=0; Path=/",
      ]);

      expect(jar.has("stale")).toBe(false);
      expect(serializeCookieJar(jar)).toBe(
        "__Host-authjs.csrf-token=csrf123; __Secure-authjs.session-token.0=part0; __Secure-authjs.session-token.1=part1; __Secure-authjs.session-token.10=part10"
      );

      // Token rotation or logout clears the earlier cookie
      jar = mergeCookieJar(jar, [
        "__Secure-authjs.session-token.0=part0_rotated; Path=/; HttpOnly",
        "__Secure-authjs.session-token.10=; Max-Age=0; Path=/",
      ]);

      expect(jar.get("__Secure-authjs.session-token.0")).toBe("part0_rotated");
      expect(jar.has("__Secure-authjs.session-token.10")).toBe(false);
    });
  });

  describe("extractVercelRegion", () => {
    it("extracts edge POP and serverless compute region when present", () => {
      expect(extractVercelRegion("bom1::sin1::rchxw-1796304434337-31933066c422")).toEqual({
        edgePop: "bom1",
        computeRegion: "sin1",
      });
    });

    it("returns edge-only POP for prerendered static hits and nulls for empty header", () => {
      expect(extractVercelRegion("bom1::cnwhs-1796304406042-045ebca37462")).toEqual({
        edgePop: "bom1",
        computeRegion: null,
      });
      expect(extractVercelRegion("")).toEqual({
        edgePop: null,
        computeRegion: null,
      });
    });
  });

  describe("computeLatencyStats", () => {
    it("computes sorted min, p50, p95, p99, max, and mean", () => {
      const samples = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
      expect(computeLatencyStats(samples)).toEqual({
        count: 20,
        minMs: 10,
        p50Ms: 100,
        p95Ms: 190,
        p99Ms: 200,
        maxMs: 200,
        meanMs: 105,
      });
    });

    it("handles empty inputs safely", () => {
      expect(computeLatencyStats([])).toEqual({
        count: 0,
        minMs: 0,
        p50Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
        maxMs: 0,
        meanMs: 0,
      });
    });
  });

  describe("parseLoadTestArgs & getDefaultRoutes", () => {
    it("clamps concurrency and iterations within safety guardrails and normalizes routes", () => {
      const parsed = parseLoadTestArgs([
        "--url",
        "https://staging.example.com/",
        "--email",
        "tester@flexicom.com",
        "-c",
        "999",
        "-n",
        "999",
        "--routes",
        "api/health, /api/gate",
        "--date",
        "2026-12-05",
      ]);

      expect(parsed.baseUrl).toBe("https://staging.example.com");
      expect(parsed.email).toBe("tester@flexicom.com");
      expect(parsed.concurrency).toBe(MAX_CONCURRENCY);
      expect(parsed.iterations).toBe(MAX_ITERATIONS);
      expect(parsed.routes).toEqual(["/api/health", "/api/gate"]);
      expect(parsed.date).toBe("2026-12-05");
    });

    it("rejects malformed URLs and returns safe read-only route sets", () => {
      expect(() => parseLoadTestArgs(["--url", "not-a-url"])).toThrow(/Invalid --url/);
      expect(() => parseLoadTestArgs(["--url", "ftp://example.com"])).toThrow(/Unsupported URL protocol/);

      expect(getDefaultRoutes({ authenticated: false })).toEqual([
        "/auth/login",
        "/api/health",
        "/api/auth/session",
      ]);

      const authRoutes = getDefaultRoutes({ authenticated: true, date: "2026-12-05" });
      expect(authRoutes).toContain("/api/production/loom/summary?date=2026-12-05&shiftId=ALL");
      expect(authRoutes).toContain("/api/production/tape-plant/planning?date=2026-12-05&shiftId=ALL");
    });
  });
});
