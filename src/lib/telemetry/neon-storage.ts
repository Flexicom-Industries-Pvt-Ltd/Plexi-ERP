import { db } from "@/lib/db";

export type StorageModuleCategory =
  | "Audit & Logs"
  | "Security Gate"
  | "Tape Plant"
  | "Loom & Roll Stock"
  | "Downstream Production"
  | "Inventory & Masters"
  | "System & Auth";

export interface RawTableStorageRow {
  tableName: string;
  totalBytes: number;
  dataBytes: number;
  indexBytes: number;
  rows: number;
  deadTuples: number;
}

export interface TableStorageDetail {
  tableName: string;
  module: StorageModuleCategory;
  rows: number;
  deadTuples: number;
  dataBytes: number;
  indexBytes: number;
  totalBytes: number;
  dataMB: number;
  indexMB: number;
  totalMB: number;
  pctOfDb: number;
}

export interface ModuleStorageSummary {
  module: StorageModuleCategory;
  tableCount: number;
  rows: number;
  dataMB: number;
  indexMB: number;
  totalBytes: number;
  totalMB: number;
  pctOfDb: number;
}

export interface MediaStorageBreakdown {
  gateUploadsCount: number;
  gateUploadsBytes: number;
  gateUploadsMB: number;
  gateExpiredCount: number;
  gateExpiredBytes: number;
  gateExpiredMB: number;
  productionPhotosCount: number;
  productionPhotosBytes: number;
  productionPhotosMB: number;
  productionExpiredCount: number;
  productionExpiredBytes: number;
  productionExpiredMB: number;
  totalMediaMB: number;
  totalExpiredMB: number;
}

export interface NeonStorageTelemetry {
  databaseName: string;
  totalDatabaseBytes: number;
  totalDatabaseMB: number;
  planQuotaMB: number;
  usagePct: number;
  totalRelationBytes: number;
  totalTableDataMB: number;
  totalIndexMB: number;
  totalRows: number;
  totalDeadTuples: number;
  tableCount: number;
  tables: TableStorageDetail[];
  byModule: ModuleStorageSummary[];
  mediaStorage: MediaStorageBreakdown;
  collectedAt: string;
}

const DEFAULT_NEON_QUOTA_MB = 512;

export function bytesToMB(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

export function classifyTableModule(tableName: string): StorageModuleCategory {
  const lower = (tableName || "").toLowerCase();

  if (lower.includes("log") || lower === "auditlog") {
    if (lower.startsWith("gate")) return "Security Gate";
    return "Audit & Logs";
  }
  if (lower.startsWith("gate")) return "Security Gate";
  if (lower.startsWith("tapeplant") || lower.includes("bobbin")) return "Tape Plant";
  if (lower.startsWith("loom") || lower === "productionroll") return "Loom & Roll Stock";
  if (
    lower.startsWith("lamination") ||
    lower.startsWith("printing") ||
    lower.startsWith("convertex") ||
    lower.startsWith("valvomatic") ||
    lower.startsWith("recycling") ||
    lower.startsWith("cutting") ||
    lower.startsWith("production") ||
    lower.startsWith("quality") ||
    lower.startsWith("shift")
  ) {
    return "Downstream Production";
  }
  if (
    lower.startsWith("inventory") ||
    lower.startsWith("stock") ||
    lower.includes("operator") ||
    lower.includes("supervisor") ||
    lower.includes("contractor") ||
    lower.includes("driver") ||
    lower.includes("party") ||
    lower.includes("category") ||
    lower.includes("location") ||
    lower.includes("unit") ||
    lower.includes("manpower") ||
    lower.includes("characteristic") ||
    lower.includes("dispatch")
  ) {
    return "Inventory & Masters";
  }

  return "System & Auth";
}

export function buildNeonStorageSnapshot(params: {
  databaseName: string;
  totalDatabaseBytes: number;
  planQuotaMB?: number;
  rawTables: RawTableStorageRow[];
  mediaStorage: MediaStorageBreakdown;
  collectedAt?: string;
}): NeonStorageTelemetry {
  const planQuotaMB =
    params.planQuotaMB && params.planQuotaMB > 0 ? params.planQuotaMB : DEFAULT_NEON_QUOTA_MB;
  const totalDatabaseBytes = Math.max(0, params.totalDatabaseBytes || 0);
  const totalDatabaseMB = bytesToMB(totalDatabaseBytes);
  const usagePct =
    planQuotaMB > 0 ? Math.min(100, Math.round((totalDatabaseMB / planQuotaMB) * 1000) / 10) : 0;

  let totalRelationBytes = 0;
  let totalDataBytes = 0;
  let totalIndexBytes = 0;
  let totalRows = 0;
  let totalDeadTuples = 0;

  const moduleMap = new Map<
    StorageModuleCategory,
    { tableCount: number; rows: number; dataBytes: number; indexBytes: number; totalBytes: number }
  >();

  const tables: TableStorageDetail[] = [...params.rawTables]
    .sort((a, b) => b.totalBytes - a.totalBytes)
    .map((row) => {
      const mod = classifyTableModule(row.tableName);
      totalRelationBytes += row.totalBytes;
      totalDataBytes += row.dataBytes;
      totalIndexBytes += row.indexBytes;
      totalRows += row.rows;
      totalDeadTuples += row.deadTuples;

      const existing = moduleMap.get(mod) || {
        tableCount: 0,
        rows: 0,
        dataBytes: 0,
        indexBytes: 0,
        totalBytes: 0,
      };
      existing.tableCount += 1;
      existing.rows += row.rows;
      existing.dataBytes += row.dataBytes;
      existing.indexBytes += row.indexBytes;
      existing.totalBytes += row.totalBytes;
      moduleMap.set(mod, existing);

      const denom = totalDatabaseBytes > 0 ? totalDatabaseBytes : totalRelationBytes || 1;
      return {
        tableName: row.tableName,
        module: mod,
        rows: row.rows,
        deadTuples: row.deadTuples,
        dataBytes: row.dataBytes,
        indexBytes: row.indexBytes,
        totalBytes: row.totalBytes,
        dataMB: bytesToMB(row.dataBytes),
        indexMB: bytesToMB(row.indexBytes),
        totalMB: bytesToMB(row.totalBytes),
        pctOfDb: Math.round((row.totalBytes / denom) * 1000) / 10,
      };
    });

  const modDenom = totalRelationBytes > 0 ? totalRelationBytes : 1;
  const byModule: ModuleStorageSummary[] = Array.from(moduleMap.entries())
    .map(([module, agg]) => ({
      module,
      tableCount: agg.tableCount,
      rows: agg.rows,
      dataMB: bytesToMB(agg.dataBytes),
      indexMB: bytesToMB(agg.indexBytes),
      totalBytes: agg.totalBytes,
      totalMB: bytesToMB(agg.totalBytes),
      pctOfDb: Math.round((agg.totalBytes / modDenom) * 1000) / 10,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes);

  return {
    databaseName: params.databaseName,
    totalDatabaseBytes,
    totalDatabaseMB,
    planQuotaMB,
    usagePct,
    totalRelationBytes,
    totalTableDataMB: bytesToMB(totalDataBytes),
    totalIndexMB: bytesToMB(totalIndexBytes),
    totalRows,
    totalDeadTuples,
    tableCount: tables.length,
    tables,
    byModule,
    mediaStorage: params.mediaStorage,
    collectedAt: params.collectedAt || new Date().toISOString(),
  };
}

/**
 * Queries live Neon PostgreSQL storage metadata and embedded upload sizes
 * with minimal overhead (3 aggregate catalog/length queries in parallel).
 */
export async function fetchNeonStorageTelemetry(): Promise<NeonStorageTelemetry> {
  const cutoffDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const cutoffDateStr = cutoffDate.toISOString().slice(0, 10);

  const [dbSizeRows, tableRowsRaw, gateMediaRows, prodMediaRows] = await Promise.all([
    db.$queryRaw<{ dbName: string; totalBytes: bigint }[]>`
      SELECT
        current_database()::text AS "dbName",
        pg_database_size(current_database())::bigint AS "totalBytes"
    `,
    db.$queryRaw<
      {
        tableName: string;
        totalBytes: bigint;
        dataBytes: bigint;
        indexBytes: bigint;
        rows: bigint;
        deadTuples: bigint;
      }[]
    >`
      SELECT
        relname::text AS "tableName",
        pg_total_relation_size(relid)::bigint AS "totalBytes",
        pg_table_size(relid)::bigint AS "dataBytes",
        pg_indexes_size(relid)::bigint AS "indexBytes",
        n_live_tup::bigint AS "rows",
        n_dead_tup::bigint AS "deadTuples"
      FROM pg_stat_user_tables
      ORDER BY pg_total_relation_size(relid) DESC
    `,
    db.$queryRaw<
      {
        totalCount: bigint;
        totalBytes: bigint;
        expiredCount: bigint;
        expiredBytes: bigint;
      }[]
    >`
      SELECT
        COUNT(*) FILTER (WHERE "fileUrl" IS NOT NULL AND "fileUrl" <> 'local-check')::bigint AS "totalCount",
        COALESCE(SUM(octet_length("fileUrl")) FILTER (WHERE "fileUrl" IS NOT NULL AND "fileUrl" <> 'local-check'), 0)::bigint AS "totalBytes",
        COUNT(*) FILTER (WHERE "fileUrl" IS NOT NULL AND "fileUrl" <> 'local-check' AND "createdAt" < ${cutoffDate})::bigint AS "expiredCount",
        COALESCE(SUM(octet_length("fileUrl")) FILTER (WHERE "fileUrl" IS NOT NULL AND "fileUrl" <> 'local-check' AND "createdAt" < ${cutoffDate}), 0)::bigint AS "expiredBytes"
      FROM "GateDocument"
    `,
    db.$queryRaw<
      {
        totalCount: bigint;
        totalBytes: bigint;
        expiredCount: bigint;
        expiredBytes: bigint;
      }[]
    >`
      SELECT
        COALESCE(SUM(cnt), 0)::bigint AS "totalCount",
        COALESCE(SUM(bytes), 0)::bigint AS "totalBytes",
        COALESCE(SUM(exp_cnt), 0)::bigint AS "expiredCount",
        COALESCE(SUM(exp_bytes), 0)::bigint AS "expiredBytes"
      FROM (
        SELECT
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL) AS cnt,
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL), 0) AS bytes,
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})) AS exp_cnt,
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})), 0) AS exp_bytes
        FROM "TapePlantTemperatureReading"
        UNION ALL
        SELECT
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL),
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL), 0),
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})),
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})), 0)
        FROM "TapePlantDriveParameter"
        UNION ALL
        SELECT
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL),
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL), 0),
          COUNT(*) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})),
          COALESCE(SUM(octet_length("photoUrl")) FILTER (WHERE "photoUrl" IS NOT NULL AND ("date" < ${cutoffDateStr} OR "createdAt" < ${cutoffDate})), 0)
        FROM "TapePlantRawMaterial"
        UNION ALL
        SELECT
          COUNT(*) FILTER (WHERE e."photoUrl" IS NOT NULL OR e."intervalPhotos" IS NOT NULL),
          COALESCE(SUM(COALESCE(octet_length(e."photoUrl"), 0) + COALESCE(octet_length(e."intervalPhotos"::text), 0)) FILTER (WHERE e."photoUrl" IS NOT NULL OR e."intervalPhotos" IS NOT NULL), 0),
          COUNT(*) FILTER (WHERE (e."photoUrl" IS NOT NULL OR e."intervalPhotos" IS NOT NULL) AND (s."date" < ${cutoffDateStr} OR e."createdAt" < ${cutoffDate})),
          COALESCE(SUM(COALESCE(octet_length(e."photoUrl"), 0) + COALESCE(octet_length(e."intervalPhotos"::text), 0)) FILTER (WHERE (e."photoUrl" IS NOT NULL OR e."intervalPhotos" IS NOT NULL) AND (s."date" < ${cutoffDateStr} OR e."createdAt" < ${cutoffDate})), 0)
        FROM "LoomReadingEntry" e
        LEFT JOIN "LoomReadingSheet" s ON s."id" = e."sheetId"
        UNION ALL
        SELECT
          COUNT(*) FILTER (WHERE c."photoUrl" IS NOT NULL),
          COALESCE(SUM(octet_length(c."photoUrl")) FILTER (WHERE c."photoUrl" IS NOT NULL), 0),
          COUNT(*) FILTER (WHERE c."photoUrl" IS NOT NULL AND (r."date" < ${cutoffDateStr} OR c."createdAt" < ${cutoffDate})),
          COALESCE(SUM(octet_length(c."photoUrl")) FILTER (WHERE c."photoUrl" IS NOT NULL AND (r."date" < ${cutoffDateStr} OR c."createdAt" < ${cutoffDate})), 0)
        FROM "LoomRollCuttingEntry" c
        LEFT JOIN "LoomRollCuttingReport" r ON r."id" = c."reportId"
      ) sub
    `,
  ]);

  const gateStats = gateMediaRows[0] || {
    totalCount: BigInt(0),
    totalBytes: BigInt(0),
    expiredCount: BigInt(0),
    expiredBytes: BigInt(0),
  };
  const prodStats = prodMediaRows[0] || {
    totalCount: BigInt(0),
    totalBytes: BigInt(0),
    expiredCount: BigInt(0),
    expiredBytes: BigInt(0),
  };

  const gateUploadsBytes = Number(gateStats.totalBytes);
  const gateExpiredBytes = Number(gateStats.expiredBytes);
  const productionPhotosBytes = Number(prodStats.totalBytes);
  const productionExpiredBytes = Number(prodStats.expiredBytes);

  const mediaStorage: MediaStorageBreakdown = {
    gateUploadsCount: Number(gateStats.totalCount),
    gateUploadsBytes,
    gateUploadsMB: bytesToMB(gateUploadsBytes),
    gateExpiredCount: Number(gateStats.expiredCount),
    gateExpiredBytes,
    gateExpiredMB: bytesToMB(gateExpiredBytes),
    productionPhotosCount: Number(prodStats.totalCount),
    productionPhotosBytes,
    productionPhotosMB: bytesToMB(productionPhotosBytes),
    productionExpiredCount: Number(prodStats.expiredCount),
    productionExpiredBytes,
    productionExpiredMB: bytesToMB(productionExpiredBytes),
    totalMediaMB: bytesToMB(gateUploadsBytes + productionPhotosBytes),
    totalExpiredMB: bytesToMB(gateExpiredBytes + productionExpiredBytes),
  };

  const rawTables: RawTableStorageRow[] = tableRowsRaw.map((r) => ({
    tableName: r.tableName,
    totalBytes: Number(r.totalBytes),
    dataBytes: Number(r.dataBytes),
    indexBytes: Number(r.indexBytes),
    rows: Number(r.rows),
    deadTuples: Number(r.deadTuples),
  }));

  const quotaEnv = Number(process.env.NEON_STORAGE_QUOTA_MB);

  return buildNeonStorageSnapshot({
    databaseName: dbSizeRows[0]?.dbName || "neondb",
    totalDatabaseBytes: Number(dbSizeRows[0]?.totalBytes || 0),
    planQuotaMB: Number.isFinite(quotaEnv) && quotaEnv > 0 ? quotaEnv : DEFAULT_NEON_QUOTA_MB,
    rawTables,
    mediaStorage,
  });
}
