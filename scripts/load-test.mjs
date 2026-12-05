#!/usr/bin/env node
/**
 * Plexi-ERP Authenticated Load & Latency Benchmark CLI
 *
 * Signs into NextAuth v5 Credentials purely in terminal memory (preserving HttpOnly
 * cookies without exposing session tokens in UI/storage), then runs bounded
 * concurrent read-only GET traffic across ERP routes and reports telemetry.
 */

import readline from "node:readline";
import {
  computeLatencyStats,
  extractVercelRegion,
  getDefaultRoutes,
  mergeCookieJar,
  parseLoadTestArgs,
  serializeCookieJar,
} from "./load-test-lib.mjs";

function printHelp() {
  console.log(`
Plexi-ERP Load & Latency Benchmark (Read-Only GET Suite)

Usage:
  npm run perf:test -- [options]

Options:
  -u, --url <baseUrl>        Target server (default: http://127.0.0.1:3000 or PERF_BASE_URL)
  -e, --email <email>        Login email for authenticated ERP routes (or PERF_EMAIL)
  -p, --password <password>  Password (or PERF_PASSWORD; prompts hidden input if omitted)
  -c, --concurrency <1-50>   Simultaneous requests per route (default: 10, max: 50)
  -n, --iterations <1-200>   Timed requests per route (default: 20, max: 200)
  -r, --routes <paths>       Comma-separated route paths (e.g. /api/health,/api/gate)
      --date <YYYY-MM-DD>    Date query param for production routes (default: today UTC)
      --timeout-ms <ms>      Per-request timeout (default: 15000)
      --no-warmup            Skip initial warmup probe per route
  -h, --help                 Show this help message

Examples:
  # Public baseline against production
  npm run perf:test -- --url https://plexi-erp-two.vercel.app

  # Authenticated staging benchmark (prompts securely for password)
  npm run perf:test -- --url https://your-staging.vercel.app --email tester@flexicom.com -c 15 -n 30
`);
}

function promptPasswordHidden(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });

    if (process.stdin.isTTY) {
      const origWrite = rl._writeToOutput;
      rl.stdoutMuted = true;
      rl._writeToOutput = function writeMasked(str) {
        if (!rl.stdoutMuted || str === promptText) {
          origWrite.call(rl, str);
        }
      };
    }

    rl.question(promptText, (answer) => {
      rl.stdoutMuted = false;
      if (process.stdin.isTTY) console.log("");
      rl.close();
      resolve(answer);
    });
  });
}

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

/**
 * Executes NextAuth v5 Credentials login in memory and returns an authenticated Cookie header.
 */
async function authenticateInMemory(baseUrl, email, password, timeoutMs) {
  let jar = new Map();

  // 1. Fetch CSRF token + initial authjs CSRF cookie
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`, {
    method: "GET",
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (csrfRes.status >= 300 && csrfRes.status < 400) {
    throw new Error(
      `CSRF endpoint redirected to ${csrfRes.headers.get("location") || "login"} (HTTP ${csrfRes.status}). Ensure the target deployment allows /api/auth/* in proxy.ts.`
    );
  }
  if (!csrfRes.ok) {
    throw new Error(`Failed to fetch CSRF token (${csrfRes.status} ${csrfRes.statusText})`);
  }
  jar = mergeCookieJar(jar, getSetCookies(csrfRes));
  const csrfBody = await csrfRes.json();
  if (!csrfBody?.csrfToken) {
    throw new Error("NextAuth /api/auth/csrf response missing csrfToken");
  }

  // 2. Submit credentials form and follow redirects manually to capture every Set-Cookie
  const formBody = new URLSearchParams({
    csrfToken: csrfBody.csrfToken,
    email,
    password,
    callbackUrl: `${baseUrl}/dashboard`,
    json: "true",
  });

  let currentUrl = `${baseUrl}/api/auth/callback/credentials`;
  let res = await fetch(currentUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: serializeCookieJar(jar),
    },
    body: formBody.toString(),
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  jar = mergeCookieJar(jar, getSetCookies(res));

  let hops = 0;
  while (res.status >= 300 && res.status < 400 && hops < 5) {
    const location = res.headers.get("location");
    if (!location) break;
    currentUrl = new URL(location, currentUrl).toString();
    if (currentUrl.includes("error=")) {
      throw new Error("Invalid credentials or inactive account (NextAuth redirected with error).");
    }
    res = await fetch(currentUrl, {
      method: "GET",
      headers: { Cookie: serializeCookieJar(jar) },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    jar = mergeCookieJar(jar, getSetCookies(res));
    hops += 1;
  }

  // Drain any unread body to release socket cleanly
  await res.arrayBuffer().catch(() => {});

  // 3. Verify live session without exposing cookie value
  const cookieHeader = serializeCookieJar(jar);
  const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: "GET",
    headers: { Cookie: cookieHeader },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!sessionRes.ok) {
    throw new Error(`Session verification failed with HTTP ${sessionRes.status}`);
  }
  const sessionData = await sessionRes.json();
  if (!sessionData?.user?.email) {
    throw new Error("Authentication did not produce an active user session. Check email/password.");
  }

  return {
    cookieHeader,
    userEmail: sessionData.user.email,
    role: sessionData.user.role || "UNKNOWN",
    cookieCount: jar.size,
  };
}

async function measureSingleGet(url, cookieHeader, timeoutMs) {
  const t0 = performance.now();
  try {
    const headers = {};
    if (cookieHeader) headers.Cookie = cookieHeader;

    const res = await fetch(url, {
      method: "GET",
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.arrayBuffer();
    const ms = performance.now() - t0;
    return {
      status: res.status,
      ms,
      vercelId: res.headers.get("x-vercel-id") || "",
      error: null,
    };
  } catch (err) {
    return {
      status: 0,
      ms: performance.now() - t0,
      vercelId: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runRouteBenchmark(baseUrl, route, opts, cookieHeader) {
  const targetUrl = `${baseUrl}${route}`;
  let warmupMs = null;
  let sampleRegion = { edgePop: null, computeRegion: null };

  if (opts.warmup) {
    const probe = await measureSingleGet(targetUrl, cookieHeader, opts.timeoutMs);
    warmupMs = Number(probe.ms.toFixed(1));
    sampleRegion = extractVercelRegion(probe.vercelId);
  }

  const results = [];
  let nextIdx = 0;
  const workerCount = Math.min(opts.concurrency, opts.iterations);
  const wallStart = performance.now();

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= opts.iterations) break;
      const outcome = await measureSingleGet(targetUrl, cookieHeader, opts.timeoutMs);
      results.push(outcome);
      if (!sampleRegion.computeRegion && outcome.vercelId) {
        sampleRegion = extractVercelRegion(outcome.vercelId);
      }
    }
  });

  await Promise.all(workers);
  const wallMs = performance.now() - wallStart;

  const statusCounts = {};
  for (const r of results) {
    const key = r.status === 0 ? "ERR" : String(r.status);
    statusCounts[key] = (statusCounts[key] || 0) + 1;
  }

  const okCount = results.filter((r) => r.status >= 200 && r.status < 400).length;
  const serverErrCount = results.filter((r) => r.status === 0 || r.status >= 500).length;
  const authErrCount = results.filter((r) => r.status === 401 || r.status === 403).length;
  const rateLimitCount = results.filter((r) => r.status === 429).length;
  const stats = computeLatencyStats(results.map((r) => r.ms));
  const rps = wallMs > 0 ? Number(((results.length / wallMs) * 1000).toFixed(1)) : 0;

  return {
    route,
    warmupMs,
    okCount,
    total: results.length,
    serverErrCount,
    authErrCount,
    rateLimitCount,
    statusSummary: Object.entries(statusCounts)
      .map(([k, v]) => `${k}x${v}`)
      .join(","),
    region:
      sampleRegion.edgePop && sampleRegion.computeRegion
        ? `${sampleRegion.edgePop}->${sampleRegion.computeRegion}`
        : sampleRegion.edgePop || "local",
    rps,
    ...stats,
  };
}

async function main() {
  let opts;
  try {
    opts = parseLoadTestArgs(process.argv.slice(2), process.env);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  let cookieHeader = "";
  let authenticated = false;

  if (opts.email) {
    let password = opts.password;
    if (!password) {
      if (!process.stdin.isTTY) {
        console.error("Error: --email provided without --password or PERF_PASSWORD in non-interactive shell.");
        process.exit(1);
      }
      password = await promptPasswordHidden(`Password for ${opts.email}: `);
    }

    console.log(`Authenticating as ${opts.email} against ${opts.baseUrl}...`);
    try {
      const auth = await authenticateInMemory(opts.baseUrl, opts.email, password, opts.timeoutMs);
      cookieHeader = auth.cookieHeader;
      authenticated = true;
      console.log(
        `Authenticated (${auth.userEmail}, role=${auth.role}, in-memory cookies=${auth.cookieCount}).`
      );
    } catch (err) {
      console.error(`Auth failed: ${err.message}`);
      process.exit(1);
    }
  } else {
    console.log(`Running unauthenticated baseline against ${opts.baseUrl} (pass --email for ERP API routes).`);
  }

  const routes = opts.routes || getDefaultRoutes({ authenticated, date: opts.date });
  console.log(
    `Benchmarking ${routes.length} routes (${opts.iterations} requests/route @ concurrency=${opts.concurrency})...\n`
  );

  const reports = [];
  for (const route of routes) {
    const row = await runRouteBenchmark(opts.baseUrl, route, opts, cookieHeader);
    reports.push(row);
  }

  console.table(
    reports.map((r) => ({
      Route: r.route,
      Region: r.region,
      Status: r.statusSummary,
      "Warmup(ms)": r.warmupMs ?? "-",
      "p50(ms)": r.p50Ms,
      "p95(ms)": r.p95Ms,
      "Max(ms)": r.maxMs,
      "Req/s": r.rps,
    }))
  );

  const totalServerErrors = reports.reduce((acc, r) => acc + r.serverErrCount, 0);
  const totalAuthErrors = authenticated ? reports.reduce((acc, r) => acc + r.authErrCount, 0) : 0;
  const totalRateLimited = reports.reduce((acc, r) => acc + r.rateLimitCount, 0);
  const slowRoutes = reports.filter((r) => r.p95Ms > 800);

  if (totalRateLimited > 0) {
    console.warn(`Warning: ${totalRateLimited} requests hit HTTP 429 rate limiting.`);
  }
  if (slowRoutes.length > 0) {
    console.warn(
      `Advisory: ${slowRoutes.length} route(s) exceeded 800ms p95 (${slowRoutes
        .map((r) => `${r.route}: ${r.p95Ms}ms`)
        .join(", ")}).`
    );
  }
  if (totalServerErrors > 0 || totalAuthErrors > 0) {
    console.error(
      `Benchmark failed: ${totalServerErrors} 5xx/network error(s), ${totalAuthErrors} unexpected auth error(s).`
    );
    process.exit(1);
  }

  console.log("All benchmark routes returned healthy responses with 0 server errors.");
}

main().catch((err) => {
  console.error("Unexpected benchmark error:", err);
  process.exit(1);
});
