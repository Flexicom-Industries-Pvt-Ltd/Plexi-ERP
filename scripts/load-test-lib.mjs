/**
 * Pure utilities for Plexi-ERP authenticated load and latency benchmarking.
 * Keeps cookie handling and metrics calculation deterministic and unit-testable.
 */

export const MAX_CONCURRENCY = 50;
export const MAX_ITERATIONS = 200;
export const DEFAULT_BASE_URL = "http://127.0.0.1:3000";
export const DEFAULT_CONCURRENCY = 10;
export const DEFAULT_ITERATIONS = 20;
export const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Parses `Set-Cookie` header strings and updates an in-memory cookie jar Map.
 * Expired (`Max-Age=0` or past `Expires`) or empty deletion cookies are removed.
 */
export function mergeCookieJar(jar, setCookieHeaders = []) {
  const nextJar = new Map(jar);
  for (const rawHeader of setCookieHeaders) {
    if (!rawHeader || typeof rawHeader !== "string") continue;
    const segments = rawHeader.split(";").map((s) => s.trim());
    const nameValue = segments[0];
    if (!nameValue) continue;

    const eqIdx = nameValue.indexOf("=");
    if (eqIdx <= 0) continue;

    const name = nameValue.slice(0, eqIdx).trim();
    const value = nameValue.slice(eqIdx + 1).trim();

    let isExpired = value === "";
    for (const attr of segments.slice(1)) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("max-age=")) {
        const seconds = Number(lower.slice("max-age=".length));
        if (Number.isFinite(seconds) && seconds <= 0) {
          isExpired = true;
        }
      } else if (lower.startsWith("expires=")) {
        const expDate = Date.parse(attr.slice("expires=".length));
        if (!Number.isNaN(expDate) && expDate <= Date.now()) {
          isExpired = true;
        }
      }
    }

    if (isExpired) {
      nextJar.delete(name);
    } else {
      nextJar.set(name, value);
    }
  }
  return nextJar;
}

/**
 * Serializes a cookie jar Map into a deterministic `Cookie` HTTP header string.
 * Orders chunked NextAuth cookies (e.g., `.0`, `.1`, `.2`) numerically.
 */
export function serializeCookieJar(jar) {
  if (!jar || jar.size === 0) return "";
  const entries = [...jar.entries()].sort(([a], [b]) => {
    const chunkA = a.match(/^(.*)\.(\d+)$/);
    const chunkB = b.match(/^(.*)\.(\d+)$/);
    if (chunkA && chunkB && chunkA[1] === chunkB[1]) {
      return Number(chunkA[2]) - Number(chunkB[2]);
    }
    return a.localeCompare(b);
  });
  return entries.map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * Extracts Vercel Edge POP and serverless compute region from `x-vercel-id`.
 * Example: `bom1::sin1::rchxw-...` -> `{ edgePop: "bom1", computeRegion: "sin1" }`.
 */
export function extractVercelRegion(vercelId) {
  if (!vercelId || typeof vercelId !== "string") {
    return { edgePop: null, computeRegion: null };
  }
  const parts = vercelId.split("::").filter(Boolean);
  if (parts.length === 0) {
    return { edgePop: null, computeRegion: null };
  }
  const edgePop = parts[0] || null;
  const computeRegion = parts.length >= 3 ? parts[1] : null;
  return { edgePop, computeRegion };
}

/**
 * Computes latency percentiles (min, p50, p95, p99, max, mean) in milliseconds.
 */
export function computeLatencyStats(samplesMs) {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) {
    return {
      count: 0,
      minMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
    };
  }

  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pct = (p) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);

  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(1)),
    p50Ms: Number(pct(50).toFixed(1)),
    p95Ms: Number(pct(95).toFixed(1)),
    p99Ms: Number(pct(99).toFixed(1)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(1)),
    meanMs: Number((sum / sorted.length).toFixed(1)),
  };
}

/**
 * Returns safe read-only (`GET`) ERP benchmark routes for unauthenticated or authenticated runs.
 */
export function getDefaultRoutes({ authenticated, date } = {}) {
  const targetDate = date || new Date().toISOString().slice(0, 10);
  if (!authenticated) {
    return ["/auth/login", "/api/health", "/api/auth/session"];
  }
  return [
    "/api/health",
    "/api/auth/session",
    "/api/production/realtime/status",
    "/api/gate?limit=20",
    `/api/production/loom/summary?date=${targetDate}&shiftId=ALL`,
    `/api/production/tape-plant/planning?date=${targetDate}&shiftId=ALL`,
    "/dashboard",
  ];
}

/**
 * Parses and validates CLI flags + env defaults with bounded concurrency guardrails.
 */
export function parseLoadTestArgs(argv = [], env = {}) {
  const opts = {
    baseUrl: (env.PERF_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    email: env.PERF_EMAIL || "",
    password: env.PERF_PASSWORD || "",
    concurrency: DEFAULT_CONCURRENCY,
    iterations: DEFAULT_ITERATIONS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    warmup: true,
    routes: null,
    date: new Date().toISOString().slice(0, 10),
    help: false,
  };

  const clampInt = (raw, fallback, min, max) => {
    const parsed = Number.parseInt(String(raw), 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      return argv[++i];
    };

    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--url" || arg === "-u") {
      opts.baseUrl = next().replace(/\/+$/, "");
    } else if (arg === "--email" || arg === "-e") {
      opts.email = next().trim();
    } else if (arg === "--password" || arg === "-p") {
      opts.password = next();
    } else if (arg === "--concurrency" || arg === "-c") {
      opts.concurrency = clampInt(next(), DEFAULT_CONCURRENCY, 1, MAX_CONCURRENCY);
    } else if (arg === "--iterations" || arg === "-n") {
      opts.iterations = clampInt(next(), DEFAULT_ITERATIONS, 1, MAX_ITERATIONS);
    } else if (arg === "--timeout-ms") {
      opts.timeoutMs = clampInt(next(), DEFAULT_TIMEOUT_MS, 1000, 60000);
    } else if (arg === "--routes" || arg === "-r") {
      opts.routes = next()
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (s.startsWith("/") ? s : `/${s}`));
    } else if (arg === "--date") {
      opts.date = next().trim();
    } else if (arg === "--no-warmup") {
      opts.warmup = false;
    } else if (arg === "--") {
      continue;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(opts.baseUrl);
  } catch {
    throw new Error(`Invalid --url value: "${opts.baseUrl}". Expected http:// or https:// URL.`);
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error(`Unsupported URL protocol "${parsedUrl.protocol}". Use http:// or https://.`);
  }

  return opts;
}
