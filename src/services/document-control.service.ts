import { db } from "@/lib/db";
import { Module, Prisma } from "@/generated/prisma";
import { withTransaction } from "@/lib/transaction";
import { logEvent } from "@/lib/logging";
import { gunzipSync, gzipSync } from "zlib";
import {
  formatRevisionedDocRef,
  sanitizeBaseRef,
  sanitizeSummarySnapshot,
} from "@/lib/document-control/document-registry";
import {
  computeDocumentAuthCode,
  computeDocumentContentHash,
  computeDocumentVerifySig,
  verifyDocumentSignature,
} from "@/lib/document-control/document-signing";
import { stampControlledPrintHtml } from "@/lib/document-control/html-stamp";
import { generateControlledVerificationHtml } from "@/lib/document-control/controlled-slip";
import { reconstructLegacyDocumentHtml } from "@/lib/document-control/legacy-reconstruct";

const MAX_DOCUMENT_HTML_BYTES = 3_500_000;

const ISSUED_DOCUMENT_PUBLIC_SELECT = {
  id: true,
  docRef: true,
  baseRef: true,
  revision: true,
  sourceModule: true,
  docType: true,
  title: true,
  channel: true,
  status: true,
  businessDate: true,
  shiftName: true,
  machineNo: true,
  referenceTag: true,
  sourceEntityId: true,
  sourceUrl: true,
  summarySnapshot: true,
  contentHash: true,
  authCode: true,
  issuedById: true,
  issuedByName: true,
  issuedByIp: true,
  issuedAt: true,
  retractedById: true,
  retractedByName: true,
  retractedAt: true,
  retractReason: true,
} satisfies Prisma.IssuedDocumentSelect;

export interface IssueDocumentInput {
  baseRef: string;
  sourceModule: string;
  docType: string;
  title: string;
  channel?: "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF";
  businessDate?: string | null;
  shiftName?: string | null;
  machineNo?: string | null;
  referenceTag?: string | null;
  sourceEntityId?: string | null;
  sourceUrl?: string | null;
  summarySnapshot?: Record<string, unknown> | null;
  documentHtml?: string | null;
  issuedById?: string | null;
  issuedByName?: string | null;
  issuedByIp?: string | null;
}

export interface ListDocumentsFilters {
  q?: string;
  sourceModule?: string;
  docType?: string;
  status?: "ISSUED" | "RETRACTED" | "";
  channel?: "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF" | "";
  shiftName?: string;
  issuedById?: string;
  dateFrom?: string;
  dateTo?: string;
  businessDateFrom?: string;
  businessDateTo?: string;
  page?: number;
  limit?: number;
}

export interface RetractDocumentInput {
  docRef: string;
  reason: string;
  retractedById?: string | null;
  retractedByName?: string | null;
}

export class DocumentControlService {
  /**
   * Atomically assigns the next sequential revision for `baseRef`,
   * persists a lean IssuedDocument record, and records AuditLog + LogEntry telemetry.
   * Existing revisions remain ISSUED unless manually retracted.
   */
  static async issueDocument(input: IssueDocumentInput) {
    const cleanBaseRef = sanitizeBaseRef(input.baseRef);
    const channel =
      input.channel === "PDF_DOWNLOAD"
        ? "PDF_DOWNLOAD"
        : input.channel === "WHATSAPP_PDF"
        ? "WHATSAPP_PDF"
        : "PRINT";
    const boundedSnapshot = sanitizeSummarySnapshot(input.summarySnapshot);
    const contentHash = computeDocumentContentHash({
      baseRef: cleanBaseRef,
      sourceModule: input.sourceModule,
      docType: input.docType,
      title: input.title,
      summarySnapshot: boundedSnapshot,
      documentHtml: input.documentHtml,
    });

    let compressedHtml: Uint8Array<ArrayBuffer> | null = null;
    if (typeof input.documentHtml === "string" && input.documentHtml.trim().length > 0) {
      const rawBuf = Buffer.from(input.documentHtml, "utf8");
      if (rawBuf.byteLength <= MAX_DOCUMENT_HTML_BYTES) {
        const gz = gzipSync(rawBuf);
        compressedHtml = new Uint8Array(gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength));
      }
    }

    const created = await withTransaction(
      {
        action: "ISSUE_DOCUMENT",
        module: Module.DOCUMENT_CONTROL,
        entityId: cleanBaseRef,
        newValues: {
          baseRef: cleanBaseRef,
          sourceModule: input.sourceModule,
          docType: input.docType,
          channel,
          referenceTag: input.referenceTag || null,
        },
      },
      async (tx, context) => {
        const agg = await tx.issuedDocument.aggregate({
          where: { baseRef: cleanBaseRef },
          _max: { revision: true },
        });
        const nextRevision = (agg._max.revision ?? 0) + 1;
        const docRef = formatRevisionedDocRef(cleanBaseRef, nextRevision);
        const authCode = computeDocumentAuthCode(docRef, contentHash);

        return tx.issuedDocument.create({
          data: {
            docRef,
            baseRef: cleanBaseRef,
            revision: nextRevision,
            sourceModule: input.sourceModule.trim().toUpperCase(),
            docType: input.docType.trim().toUpperCase(),
            title: input.title.trim().slice(0, 180),
            channel,
            status: "ISSUED",
            businessDate: input.businessDate?.trim() || null,
            shiftName: input.shiftName?.trim() || null,
            machineNo: input.machineNo?.trim() || null,
            referenceTag: input.referenceTag?.trim().slice(0, 120) || null,
            sourceEntityId: input.sourceEntityId?.trim() || null,
            sourceUrl: input.sourceUrl?.trim().slice(0, 300) || null,
            summarySnapshot: boundedSnapshot ?? Prisma.JsonNull,
            contentHash,
            authCode,
            ...(compressedHtml ? { documentHtmlGz: compressedHtml } : {}),
            issuedById: input.issuedById || context.userId || null,
            issuedByName: input.issuedByName?.trim() || null,
            issuedByIp: input.issuedByIp || context.ipAddress || null,
          },
          select: ISSUED_DOCUMENT_PUBLIC_SELECT,
        });
      }
    );

    const verifySig = computeDocumentVerifySig({
      docRef: created.docRef,
      baseRef: created.baseRef,
      revision: created.revision,
      sourceModule: created.sourceModule,
      docType: created.docType,
      contentHash: created.contentHash,
    });

    void logEvent({
      userId: created.issuedById ?? undefined,
      module: "DOCUMENT_CONTROL",
      severity: "INFO",
      action: `DOCUMENT_ISSUED:${channel}`,
      payload: {
        docRef: created.docRef,
        baseRef: created.baseRef,
        revision: created.revision,
        sourceModule: created.sourceModule,
        docType: created.docType,
        referenceTag: created.referenceTag,
        authCode: created.authCode,
      },
    });

    return {
      ...created,
      verifySig,
    };
  }

  /**
   * Lists issued documents with cursor-friendly pagination, instant multi-field Doc Ref search,
   * multi-facet filters, and headline KPI counts.
   */
  static async listDocuments(filters: ListDocumentsFilters = {}) {
    const page = Math.max(1, Math.floor(filters.page || 1));
    const limit = Math.min(100, Math.max(10, Math.floor(filters.limit || 25)));
    const skip = (page - 1) * limit;

    const where: Prisma.IssuedDocumentWhereInput = {};
    const andClauses: Prisma.IssuedDocumentWhereInput[] = [];

    const query = filters.q?.trim();
    if (query) {
      andClauses.push({
        OR: [
          { docRef: { contains: query, mode: "insensitive" } },
          { baseRef: { contains: query, mode: "insensitive" } },
          { referenceTag: { contains: query, mode: "insensitive" } },
          { title: { contains: query, mode: "insensitive" } },
          { issuedByName: { contains: query, mode: "insensitive" } },
          { machineNo: { contains: query, mode: "insensitive" } },
          { retractReason: { contains: query, mode: "insensitive" } },
        ],
      });
    }

    if (filters.sourceModule) {
      where.sourceModule = filters.sourceModule.trim().toUpperCase();
    }
    if (filters.docType) {
      where.docType = filters.docType.trim().toUpperCase();
    }
    if (filters.status === "ISSUED" || filters.status === "RETRACTED") {
      where.status = filters.status;
    }
    if (
      filters.channel === "PRINT" ||
      filters.channel === "PDF_DOWNLOAD" ||
      filters.channel === "WHATSAPP_PDF"
    ) {
      where.channel = filters.channel;
    }
    if (filters.shiftName?.trim()) {
      where.shiftName = { contains: filters.shiftName.trim(), mode: "insensitive" };
    }
    if (filters.issuedById?.trim()) {
      where.issuedById = filters.issuedById.trim();
    }

    if (filters.dateFrom || filters.dateTo) {
      const issuedAtFilter: Prisma.DateTimeFilter = {};
      if (filters.dateFrom) {
        const start = new Date(`${filters.dateFrom}T00:00:00.000Z`);
        if (!Number.isNaN(start.getTime())) issuedAtFilter.gte = start;
      }
      if (filters.dateTo) {
        const end = new Date(`${filters.dateTo}T23:59:59.999Z`);
        if (!Number.isNaN(end.getTime())) issuedAtFilter.lte = end;
      }
      if (issuedAtFilter.gte || issuedAtFilter.lte) {
        where.issuedAt = issuedAtFilter;
      }
    }

    if (filters.businessDateFrom || filters.businessDateTo) {
      const bDateFilter: Prisma.StringNullableFilter = {};
      if (filters.businessDateFrom) bDateFilter.gte = filters.businessDateFrom;
      if (filters.businessDateTo) bDateFilter.lte = filters.businessDateTo;
      where.businessDate = bDateFilter;
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [items, total, issuedTotal, retractedTotal, issuedToday, issuers] = await Promise.all([
      db.issuedDocument.findMany({
        where,
        orderBy: [{ issuedAt: "desc" }],
        skip,
        take: limit,
        select: ISSUED_DOCUMENT_PUBLIC_SELECT,
      }),
      db.issuedDocument.count({ where }),
      db.issuedDocument.count({ where: { status: "ISSUED" } }),
      db.issuedDocument.count({ where: { status: "RETRACTED" } }),
      db.issuedDocument.count({ where: { issuedAt: { gte: startOfToday } } }),
      db.issuedDocument.findMany({
        where: { issuedById: { not: null } },
        distinct: ["issuedById"],
        select: { issuedById: true, issuedByName: true },
        orderBy: { issuedByName: "asc" },
        take: 100,
      }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      stats: {
        totalAll: issuedTotal + retractedTotal,
        issuedCount: issuedTotal,
        retractedCount: retractedTotal,
        issuedTodayCount: issuedToday,
      },
      filterOptions: {
        issuers: issuers
          .filter((u) => Boolean(u.issuedById))
          .map((u) => ({
            id: u.issuedById!,
            name: u.issuedByName || "Unknown User",
          })),
      },
    };
  }

  /**
   * Resolves a document by exact `docRef` (or latest revision if queried by `baseRef`),
   * along with all sibling revisions for full revision history traceability.
   */
  static async getDocumentByRef(rawRef: string) {
    const cleanRef = rawRef.trim().toUpperCase();
    if (!cleanRef) return null;

    let doc = await db.issuedDocument.findUnique({
      where: { docRef: cleanRef },
      select: ISSUED_DOCUMENT_PUBLIC_SELECT,
    });

    if (!doc) {
      doc = await db.issuedDocument.findFirst({
        where: { baseRef: cleanRef },
        orderBy: { revision: "desc" },
        select: ISSUED_DOCUMENT_PUBLIC_SELECT,
      });
    }

    if (!doc) return null;

    const revisions = await db.issuedDocument.findMany({
      where: { baseRef: doc.baseRef },
      orderBy: { revision: "desc" },
      select: {
        id: true,
        docRef: true,
        revision: true,
        channel: true,
        status: true,
        issuedByName: true,
        issuedAt: true,
        retractedByName: true,
        retractedAt: true,
        retractReason: true,
      },
    });

    const verifySig = computeDocumentVerifySig({
      docRef: doc.docRef,
      baseRef: doc.baseRef,
      revision: doc.revision,
      sourceModule: doc.sourceModule,
      docType: doc.docType,
      contentHash: doc.contentHash,
    });
    const authCode = doc.authCode || computeDocumentAuthCode(doc.docRef, doc.contentHash);

    return {
      document: {
        ...doc,
        authCode,
        verifySig,
      },
      revisions,
    };
  }

  /**
   * Manually retracts (voids) an issued document with a mandatory audit reason.
   * Underlying submitted business reports are never modified.
   */
  static async retractDocument(input: RetractDocumentInput) {
    const cleanRef = input.docRef.trim().toUpperCase();
    const reason = input.reason.trim();
    if (!cleanRef) {
      throw new Error("Document reference number is required.");
    }
    if (reason.length < 3) {
      throw new Error("A retraction reason of at least 3 characters is required.");
    }

    const updated = await withTransaction(
      {
        action: "RETRACT_DOCUMENT",
        module: Module.DOCUMENT_CONTROL,
        entityId: cleanRef,
        oldValues: { status: "ISSUED" },
        newValues: { status: "RETRACTED", retractReason: reason },
      },
      async (tx, context) => {
        const existing = await tx.issuedDocument.findUnique({
          where: { docRef: cleanRef },
        });
        if (!existing) {
          throw new Error(`Issued document "${cleanRef}" was not found.`);
        }
        if (existing.status === "RETRACTED") {
          throw new Error(`Document "${cleanRef}" has already been retracted.`);
        }

        return tx.issuedDocument.update({
          where: { id: existing.id },
          data: {
            status: "RETRACTED",
            retractedById: input.retractedById || context.userId || null,
            retractedByName: input.retractedByName?.trim() || "Authorized User",
            retractedAt: new Date(),
            retractReason: reason.slice(0, 500),
          },
          select: ISSUED_DOCUMENT_PUBLIC_SELECT,
        });
      }
    );

    void logEvent({
      userId: updated.retractedById ?? undefined,
      module: "DOCUMENT_CONTROL",
      severity: "NOTICE",
      action: "DOCUMENT_RETRACTED",
      payload: {
        docRef: updated.docRef,
        baseRef: updated.baseRef,
        sourceModule: updated.sourceModule,
        docType: updated.docType,
        retractReason: updated.retractReason,
      },
    });

    return updated;
  }

  /**
   * Builds the full printable HTML for a controlled document reprint (both active ISSUED
   * and voided RETRACTED copies). Re-stamps the live status + RETRACTED watermark onto
   * the stored document HTML snapshot, or falls back to the verification slip for legacy rows.
   */
  static async getPrintableDocumentByRef(
    rawRef: string,
    options: { origin?: string; actorId?: string | null } = {}
  ) {
    const cleanRef = rawRef.trim().toUpperCase();
    if (!cleanRef) return null;

    let doc = await db.issuedDocument.findUnique({
      where: { docRef: cleanRef },
    });

    if (!doc) {
      doc = await db.issuedDocument.findFirst({
        where: { baseRef: cleanRef },
        orderBy: { revision: "desc" },
      });
    }

    if (!doc) return null;

    let html: string;
    let isFallbackVerification = false;
    let rawHtml = doc.documentHtmlGz
      ? gunzipSync(Buffer.from(doc.documentHtmlGz)).toString("utf8")
      : null;

    if (!rawHtml) {
      rawHtml = await reconstructLegacyDocumentHtml(doc);
      if (rawHtml && Buffer.byteLength(rawHtml, "utf8") <= MAX_DOCUMENT_HTML_BYTES) {
        const gz = gzipSync(Buffer.from(rawHtml, "utf8"));
        const compressed = new Uint8Array(gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength));
        await db.issuedDocument
          .updateMany({
            where: { id: doc.id, documentHtmlGz: null },
            data: { documentHtmlGz: compressed },
          })
          .catch(() => undefined);
      }
    }

    const verifySig = computeDocumentVerifySig({
      docRef: doc.docRef,
      baseRef: doc.baseRef,
      revision: doc.revision,
      sourceModule: doc.sourceModule,
      docType: doc.docType,
      contentHash: doc.contentHash,
    });
    const authCode = doc.authCode || computeDocumentAuthCode(doc.docRef, doc.contentHash);

    if (rawHtml) {
      html = stampControlledPrintHtml(rawHtml, {
        docRef: doc.docRef,
        baseRef: doc.baseRef,
        revision: doc.revision,
        status: doc.status,
        issuedAt: doc.issuedAt,
        issuedByName: doc.issuedByName,
        retractedAt: doc.retractedAt,
        retractedByName: doc.retractedByName,
        retractReason: doc.retractReason,
        isReprint: true,
        authCode,
        verifySig,
        origin: options.origin,
      });
    } else {
      isFallbackVerification = true;
      html = generateControlledVerificationHtml({
        docRef: doc.docRef,
        baseRef: doc.baseRef,
        revision: doc.revision,
        sourceModule: doc.sourceModule,
        docType: doc.docType,
        title: doc.title,
        channel: doc.channel,
        status: doc.status,
        businessDate: doc.businessDate,
        shiftName: doc.shiftName,
        machineNo: doc.machineNo,
        referenceTag: doc.referenceTag,
        summarySnapshot:
          doc.summarySnapshot && typeof doc.summarySnapshot === "object"
            ? (doc.summarySnapshot as Record<string, unknown>)
            : null,
        issuedByName: doc.issuedByName,
        issuedAt: doc.issuedAt,
        retractedByName: doc.retractedByName,
        retractedAt: doc.retractedAt,
        retractReason: doc.retractReason,
        authCode,
        verifySig,
      });
    }

    void logEvent({
      userId: options.actorId ?? undefined,
      module: "DOCUMENT_CONTROL",
      severity: "INFO",
      action: "DOCUMENT_REPRINTED",
      payload: {
        docRef: doc.docRef,
        status: doc.status,
        usedStoredSnapshot: !isFallbackVerification,
      },
    });

    return {
      docRef: doc.docRef,
      status: doc.status,
      isFallbackVerification,
      html,
    };
  }

  /**
   * Public zero-login document authenticity check used when external parties scan the QR code.
   * Requires a matching HMAC signature to expose snapshot metrics; checks retracted & superseded revisions.
   */
  static async verifyPublicDocument(
    rawRef: string,
    rawSig?: string | null,
    scanContext: { ip?: string | null; userAgent?: string | null; authCodeInput?: string | null } = {}
  ) {
    const cleanRef = rawRef.trim().toUpperCase();
    if (!cleanRef) {
      return {
        found: false,
        verdict: "NOT_FOUND" as const,
        signatureValid: false,
      };
    }

    let doc = await db.issuedDocument.findUnique({
      where: { docRef: cleanRef },
      select: ISSUED_DOCUMENT_PUBLIC_SELECT,
    });

    if (!doc) {
      doc = await db.issuedDocument.findFirst({
        where: { baseRef: cleanRef },
        orderBy: { revision: "desc" },
        select: ISSUED_DOCUMENT_PUBLIC_SELECT,
      });
    }

    if (!doc) {
      void logEvent({
        module: "DOCUMENT_CONTROL",
        severity: "WARN",
        action: "DOCUMENT_VERIFY_SCAN",
        payload: {
          docRef: cleanRef,
          verdict: "NOT_FOUND",
          ip: scanContext.ip || null,
          userAgent: scanContext.userAgent || null,
        },
      });
      return {
        found: false,
        verdict: "NOT_FOUND" as const,
        signatureValid: false,
      };
    }

    const expectedAuthCode = doc.authCode || computeDocumentAuthCode(doc.docRef, doc.contentHash);
    const sigMatch = verifyDocumentSignature(
      {
        docRef: doc.docRef,
        baseRef: doc.baseRef,
        revision: doc.revision,
        sourceModule: doc.sourceModule,
        docType: doc.docType,
        contentHash: doc.contentHash,
      },
      rawSig
    );
    const authCodeMatch =
      Boolean(scanContext.authCodeInput?.trim()) &&
      scanContext.authCodeInput!.trim().toUpperCase() === expectedAuthCode.toUpperCase();
    const signatureValid = sigMatch || authCodeMatch;

    const latestRevRow = await db.issuedDocument.findFirst({
      where: { baseRef: doc.baseRef },
      orderBy: { revision: "desc" },
      select: {
        docRef: true,
        revision: true,
        status: true,
        issuedAt: true,
      },
    });

    const isSuperseded = Boolean(latestRevRow && latestRevRow.revision > doc.revision);
    let verdict: "AUTHENTIC" | "SUPERSEDED" | "RETRACTED" | "INVALID_SIGNATURE";
    if (!signatureValid) {
      verdict = "INVALID_SIGNATURE";
    } else if (doc.status === "RETRACTED") {
      verdict = "RETRACTED";
    } else if (isSuperseded) {
      verdict = "SUPERSEDED";
    } else {
      verdict = "AUTHENTIC";
    }

    void logEvent({
      module: "DOCUMENT_CONTROL",
      severity: verdict === "AUTHENTIC" ? "INFO" : "WARN",
      action: "DOCUMENT_VERIFY_SCAN",
      payload: {
        docRef: doc.docRef,
        verdict,
        signatureValid,
        ip: scanContext.ip || null,
        userAgent: scanContext.userAgent || null,
      },
    });

    return {
      found: true,
      verdict,
      signatureValid,
      hasProvidedToken: Boolean(rawSig?.trim() || scanContext.authCodeInput?.trim()),
      document: {
        docRef: doc.docRef,
        baseRef: doc.baseRef,
        revision: doc.revision,
        sourceModule: doc.sourceModule,
        docType: doc.docType,
        title: doc.title,
        channel: doc.channel,
        status: doc.status,
        businessDate: doc.businessDate,
        shiftName: doc.shiftName,
        machineNo: doc.machineNo,
        referenceTag: doc.referenceTag,
        issuedByName: doc.issuedByName,
        issuedAt: doc.issuedAt,
        retractedByName: doc.retractedByName,
        retractedAt: doc.retractedAt,
        retractReason: doc.retractReason,
        authCode: signatureValid ? expectedAuthCode : null,
        contentHashPrefix: doc.contentHash ? doc.contentHash.slice(0, 12).toUpperCase() : null,
        summarySnapshot: signatureValid ? doc.summarySnapshot : null,
        latestRevision: latestRevRow
          ? {
              docRef: latestRevRow.docRef,
              revision: latestRevRow.revision,
              status: latestRevRow.status,
              issuedAt: latestRevRow.issuedAt,
            }
          : null,
      },
    };
  }
}
