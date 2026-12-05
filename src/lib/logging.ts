import { v4 as uuidv4 } from 'uuid';
import { db as prisma } from './db';
import { scheduleRetentionBackground } from '@/lib/retention/schedule-background';

// ──────────────────────────────────────────────
// Severity Levels (PRD §12)
// ──────────────────────────────────────────────
export type LogSeverity = 'INFO' | 'NOTICE' | 'WARN' | 'ERROR' | 'CRITICAL' | 'SECURITY';

// ──────────────────────────────────────────────
// Sensitive Field Redaction (PRD §14)
// ──────────────────────────────────────────────
const SENSITIVE_KEYS = new Set([
  'password', 'newpassword', 'currentpassword', 'confirmpassword',
  'token', 'accesstoken', 'refreshtoken',
  'secret', 'apikey', 'api_key',
  'authorization', 'cookie', 'set-cookie',
  'credit_card', 'creditcard', 'cvv', 'ssn',
]);

const MAX_LOG_DEPTH = 6;
const MAX_STRING_LENGTH = 2048;
const MAX_ARRAY_ITEMS = 50;
const DATA_URI_OMIT_THRESHOLD = 512;

function sanitizeLogValue(value: any, depth = 0): any {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > DATA_URI_OMIT_THRESHOLD) {
      return `[DATA_URI_OMITTED:${value.length}b]`;
    }
    if (value.length > MAX_STRING_LENGTH) {
      return `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED:${value.length}c]`;
    }
    return value;
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (depth >= MAX_LOG_DEPTH) {
    return '[MAX_DEPTH_OMITTED]';
  }

  if (Array.isArray(value)) {
    const sliced = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeLogValue(item, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) {
      sliced.push({ _truncatedItems: value.length - MAX_ARRAY_ITEMS, _totalItems: value.length });
    }
    return sliced;
  }

  const sanitized: Record<string, any> = {};
  for (const key of Object.keys(value)) {
    const lowerKey = key.toLowerCase().replace(/[-_]/g, '');
    if (SENSITIVE_KEYS.has(lowerKey)) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = sanitizeLogValue(value[key], depth + 1);
    }
  }
  return sanitized;
}

/**
 * Recursively sanitize sensitive fields, oversized strings/arrays, and Base64 data URIs.
 * Returns sanitized data in both slots so callers never persist raw plaintext secrets.
 */
export function redactPayload(payload: any): { original: any; redacted: any } {
  const sanitized = sanitizeLogValue(payload, 0);
  return { original: sanitized, redacted: sanitized };
}

/**
 * Extract only changed fields between two sanitized entity snapshots to minimize LogDiff bloat.
 */
export function computeChangedFields(before: any, after: any): {
  changedKeys: string[];
  beforeDiff: any;
  afterDiff: any;
} {
  const cleanBefore = sanitizeLogValue(before, 0);
  const cleanAfter = sanitizeLogValue(after, 0);

  if (
    !cleanBefore ||
    !cleanAfter ||
    typeof cleanBefore !== 'object' ||
    typeof cleanAfter !== 'object' ||
    Array.isArray(cleanBefore) ||
    Array.isArray(cleanAfter)
  ) {
    return { changedKeys: [], beforeDiff: cleanBefore ?? {}, afterDiff: cleanAfter ?? {} };
  }

  const keys = Array.from(new Set([...Object.keys(cleanBefore), ...Object.keys(cleanAfter)]));
  const changedKeys: string[] = [];
  const beforeDiff: Record<string, any> = {};
  const afterDiff: Record<string, any> = {};

  for (const key of keys) {
    if (JSON.stringify(cleanBefore[key]) !== JSON.stringify(cleanAfter[key])) {
      changedKeys.push(key);
      if (key in cleanBefore) beforeDiff[key] = cleanBefore[key];
      if (key in cleanAfter) afterDiff[key] = cleanAfter[key];
    }
  }

  return { changedKeys, beforeDiff, afterDiff };
}

// ──────────────────────────────────────────────
// User-Agent Parser (PRD §6)
// ──────────────────────────────────────────────
export interface ParsedUA {
  browser: string | null;
  os: string | null;
  deviceType: string | null;
}

export function parseUserAgent(ua: string | null | undefined): ParsedUA {
  if (!ua) return { browser: null, os: null, deviceType: null };

  // Browser detection
  let browser: string | null = null;
  if (ua.includes('Edg/')) {
    const match = ua.match(/Edg\/([\d.]+)/);
    browser = `Edge ${match?.[1]?.split('.')[0] || ''}`.trim();
  } else if (ua.includes('Chrome/') && !ua.includes('Chromium/')) {
    const match = ua.match(/Chrome\/([\d.]+)/);
    browser = `Chrome ${match?.[1]?.split('.')[0] || ''}`.trim();
  } else if (ua.includes('Firefox/')) {
    const match = ua.match(/Firefox\/([\d.]+)/);
    browser = `Firefox ${match?.[1]?.split('.')[0] || ''}`.trim();
  } else if (ua.includes('Safari/') && !ua.includes('Chrome/')) {
    const match = ua.match(/Version\/([\d.]+)/);
    browser = `Safari ${match?.[1]?.split('.')[0] || ''}`.trim();
  } else {
    browser = 'Unknown Browser';
  }

  // OS detection
  let os: string | null = null;
  if (ua.includes('Windows NT 10.0')) {
    os = ua.includes('Windows NT 10.0; Win64') ? 'Windows 10/11' : 'Windows 10';
  } else if (ua.includes('Windows NT')) {
    os = 'Windows';
  } else if (ua.includes('Mac OS X')) {
    const match = ua.match(/Mac OS X ([\d_]+)/);
    os = `macOS ${match?.[1]?.replace(/_/g, '.') || ''}`.trim();
  } else if (ua.includes('Linux')) {
    os = ua.includes('Android') ? 'Android' : 'Linux';
  } else if (ua.includes('iPhone') || ua.includes('iPad')) {
    os = 'iOS';
  } else {
    os = 'Unknown OS';
  }

  // Device type
  let deviceType: string | null = 'desktop';
  if (/Mobi|Android|iPhone/i.test(ua)) {
    deviceType = 'mobile';
  } else if (/iPad|Tablet/i.test(ua)) {
    deviceType = 'tablet';
  }

  return { browser, os, deviceType };
}

// ──────────────────────────────────────────────
// Core Logging Function (PRD §2, §3, §4)
// ──────────────────────────────────────────────
export interface LogEventParams {
  userId?: string;
  module: string;
  severity: LogSeverity;
  action: string;
  payload?: any;
  ip?: string | null;
  location?: string | null;
  userAgent?: string | null;
  durationMs?: number | null;
  meta?: any;
  // Request-level fields
  httpMethod?: string | null;
  url?: string | null;
  statusCode?: number | null;
  diffs?: {
    entity: string;
    entityId: string;
    before: any;
    after: any;
  }[];
}

export async function logEvent(params: LogEventParams): Promise<string> {
  const correlationId = uuidv4();
  const { redacted } = redactPayload(params.payload ?? {});

  let ip = params.ip;
  let userAgent = params.userAgent;
  let httpMethod = params.httpMethod;
  let url = params.url;
  let durationMs = params.durationMs;
  let statusCode = params.statusCode;

  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    if (ip === undefined) ip = h.get("x-forwarded-for") || h.get("x-real-ip");
    if (userAgent === undefined) userAgent = h.get("user-agent");
    if (httpMethod === undefined) httpMethod = h.get("x-request-method");
    if (url === undefined) url = h.get("x-request-url");
    if (durationMs === undefined) {
      const startStr = h.get("x-request-start");
      if (startStr) {
        durationMs = Date.now() - parseInt(startStr, 10);
      }
    }
    // We assume 200 for normal flow unless explicitly provided
    if (statusCode === undefined && httpMethod) statusCode = 200;
  } catch (err) {
    // Not running inside a Next.js request context
  }

  const ua = parseUserAgent(userAgent);

  scheduleRetentionBackground(async () => {
    try {
      const entry = await prisma.logEntry.create({
        data: {
          correlationId,
          userId: params.userId,
          module: params.module,
          severity: params.severity,
          action: params.action,
          // Store single sanitized copy (never persist raw secrets/data URIs or 2x duplicate blobs)
          payload: redacted ?? {},
          redactedPayload: {},
          ip: ip ?? null,
          location: params.location ?? null,
          userAgent: userAgent ?? null,
          durationMs: durationMs ?? null,
          meta: params.meta ?? undefined,
          // Request-level
          httpMethod: httpMethod ?? null,
          url: url ?? null,
          statusCode: statusCode ?? null,
          // Parsed device info
          deviceType: ua.deviceType,
          browser: ua.browser,
          os: ua.os,
          ...(params.diffs && params.diffs.length > 0 ? {
            diffs: {
              create: params.diffs
            }
          } : {})
        },
      });

      // Push to any SSE listeners (fire-and-forget)
      pushRealtime(entry);
    } catch (err) {
      console.error('[LogService] Failed to write log entry:', err);
    }
  });

  return correlationId;
}

// ──────────────────────────────────────────────
// Data-Diff Logging (PRD §4)
// ──────────────────────────────────────────────
export async function logDiff(params: {
  userId?: string;
  entity: string;
  entityId: string;
  before: any;
  after: any;
  module?: string;
  ip?: string | null;
  userAgent?: string | null;
  httpMethod?: string | null;
  url?: string | null;
  statusCode?: number | null;
}): Promise<string> {
  const { changedKeys, beforeDiff, afterDiff } = computeChangedFields(params.before, params.after);
  return logEvent({
    userId: params.userId,
    module: params.module ?? 'DATA_CHANGE',
    severity: 'INFO',
    action: `Data Change: ${params.entity}`,
    payload: { entity: params.entity, entityId: params.entityId, changedKeys },
    ip: params.ip,
    userAgent: params.userAgent,
    httpMethod: params.httpMethod,
    url: params.url,
    statusCode: params.statusCode,
    diffs: [{
      entity: params.entity,
      entityId: params.entityId,
      before: beforeDiff,
      after: afterDiff,
    }]
  });
}

// ──────────────────────────────────────────────
// SSE Real-time Push (PRD §16)
// ──────────────────────────────────────────────
const listeners = new Set<any>();

export function registerLogListener(res: any) {
  listeners.add(res);
  res.on('close', () => listeners.delete(res));
}

function pushRealtime(entry: any) {
  if (!entry) return;
  const payload = JSON.stringify({
    id: entry.id,
    correlationId: entry.correlationId,
    module: entry.module,
    severity: entry.severity,
    action: entry.action,
    timestamp: entry.timestamp,
    userId: entry.userId,
    ip: entry.ip,
    httpMethod: entry.httpMethod,
    url: entry.url,
    statusCode: entry.statusCode,
    durationMs: entry.durationMs,
    browser: entry.browser,
    os: entry.os,
    deviceType: entry.deviceType,
  });
  listeners.forEach((res) => {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      listeners.delete(res);
    }
  });
}

export default prisma;
