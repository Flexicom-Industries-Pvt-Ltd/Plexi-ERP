import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getAuthenticatedUserWithRole } from '@/lib/permissions';
import { triggerOpportunisticLogPrune } from '@/lib/retention/log-retention';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  triggerOpportunisticLogPrune();
  const user = await getAuthenticatedUserWithRole();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const hasAccess =
    user.role?.name === 'SUPERADMIN' ||
    user.role?.permissions.some(
      (p) => p.module === 'SETTINGS' && p.canRead
    );

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50')));
  const moduleParam = searchParams.get('module') || undefined;
  const severity = searchParams.get('severity') || undefined;
  const action = searchParams.get('action') || undefined;
  const search = searchParams.get('search') || undefined;
  const from = searchParams.get('from') || undefined;
  const to = searchParams.get('to') || undefined;
  const httpMethod = searchParams.get('httpMethod') || undefined;
  const statusCode = searchParams.get('statusCode') || undefined;
  const userId = searchParams.get('userId') || undefined;
  const sortBy = searchParams.get('sortBy') || 'timestamp';
  const sortOrder = (searchParams.get('sortOrder') || 'desc') as 'asc' | 'desc';

  // Build where clause
  const where: any = {};
  if (moduleParam) where.module = moduleParam;
  if (severity) where.severity = severity;
  if (httpMethod) where.httpMethod = httpMethod;
  if (userId) where.userId = userId;
  if (action) where.action = { contains: action, mode: 'insensitive' };

  // Status code range filtering (2xx, 4xx, 5xx)
  if (statusCode) {
    const code = parseInt(statusCode);
    if (code === 200) {
      where.statusCode = { gte: 200, lt: 300 };
    } else if (code === 400) {
      where.statusCode = { gte: 400, lt: 500 };
    } else if (code === 500) {
      where.statusCode = { gte: 500, lt: 600 };
    } else {
      where.statusCode = code;
    }
  }

  if (search) {
    where.OR = [
      { action: { contains: search, mode: 'insensitive' } },
      { module: { contains: search, mode: 'insensitive' } },
      { correlationId: { contains: search, mode: 'insensitive' } },
      { ip: { contains: search, mode: 'insensitive' } },
      { url: { contains: search, mode: 'insensitive' } },
      { userAgent: { contains: search, mode: 'insensitive' } },
    ];
  }
  if (from || to) {
    where.timestamp = {};
    if (from) where.timestamp.gte = new Date(from);
    if (to) where.timestamp.lte = new Date(to);
  }

  // ── Parallel: fetch logs, count, and aggregate stats ──
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [logs, total, errorsToday, warningsToday, securityToday, avgDuration, uniqueUsers] = await Promise.all([
    db.logEntry.findMany({
      where,
      orderBy: { [sortBy]: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        timestamp: true,
        userId: true,
        correlationId: true,
        module: true,
        severity: true,
        action: true,
        payload: true,
        ip: true,
        location: true,
        userAgent: true,
        durationMs: true,
        meta: true,
        httpMethod: true,
        url: true,
        statusCode: true,
        deviceType: true,
        browser: true,
        os: true,
        diffs: true,
      },
    }),
    db.logEntry.count({ where }),
    db.logEntry.count({
      where: { severity: 'ERROR', timestamp: { gte: todayStart } },
    }),
    db.logEntry.count({
      where: { severity: 'WARN', timestamp: { gte: todayStart } },
    }),
    db.logEntry.count({
      where: { severity: 'SECURITY', timestamp: { gte: todayStart } },
    }),
    db.logEntry.aggregate({
      _avg: { durationMs: true },
      where: { durationMs: { not: null }, timestamp: { gte: todayStart } },
    }),
    db.logEntry.findMany({
      where: { timestamp: { gte: todayStart }, userId: { not: null } },
      distinct: ['userId'],
      select: { userId: true },
    }),
  ]);

  // Enrich logs with user information
  const userIds = Array.from(new Set(logs.map((log) => log.userId).filter(Boolean))) as string[];
  const users = userIds.length > 0
    ? await db.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const enrichedLogs = logs.map((log) => ({
    ...log,
    user: log.userId ? userMap.get(log.userId) ?? null : null,
  }));

  // Fetch distinct modules for filter options
  const distinctModules = await db.logEntry.findMany({
    distinct: ['module'],
    select: { module: true },
    orderBy: { module: 'asc' },
  });

  // Fetch all users for the user filter dropdown
  const allUsers = await db.user.findMany({
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });

  return NextResponse.json({
    data: enrichedLogs,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    stats: {
      total,
      errorsToday,
      warningsToday,
      securityToday,
      avgDurationMs: Math.round(avgDuration._avg.durationMs ?? 0),
      uniqueUsersToday: uniqueUsers.length,
    },
    filterOptions: {
      modules: distinctModules.map((m) => m.module),
      users: allUsers,
    },
  });
}
