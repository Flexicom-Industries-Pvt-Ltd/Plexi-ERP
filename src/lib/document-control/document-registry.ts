export const DOCUMENT_SOURCE_MODULES = [
  { value: "SECURITY_GATE", label: "Security & Gate" },
  { value: "TAPE_PLANT", label: "Tape Plant" },
  { value: "LOOM", label: "Loom Weaving" },
  { value: "LAMINATION", label: "Lamination" },
  { value: "PRINTING", label: "Printing" },
  { value: "CONVERTEX", label: "Convertex" },
  { value: "VALVOMATIC", label: "Valvomatic" },
  { value: "RECYCLING_PLANT", label: "Recycling Plant (RP)" },
  { value: "PRODUCTION", label: "Production / Roll Trace" },
  { value: "DATA_CENTRE", label: "Data Centre" },
] as const;

export type DocumentSourceModule = (typeof DOCUMENT_SOURCE_MODULES)[number]["value"];

export const DOCUMENT_TYPES = [
  { value: "GATE_TRANSPORT_SLIP", label: "Gate Transport Slip" },
  { value: "PLANNING_SHEET", label: "Planning Sheet" },
  { value: "TEMPERATURE_SHEET", label: "Process Temperature Sheet" },
  { value: "DRIVE_PARAMETER_SHEET", label: "Drive Parameter Sheet" },
  { value: "RAW_MATERIAL_REPORT", label: "Raw Material Report" },
  { value: "POST_PRODUCTION_SHEET", label: "Post Production Sheet" },
  { value: "BOBBIN_ISSUE_SLIP", label: "Bobbin Issue Slip" },
  { value: "BOBBIN_INWARD_SLIP", label: "Bobbin Inward Slip" },
  { value: "BOBBIN_STOCK_REPORT", label: "Bobbin Stock Summary" },
  { value: "TAPE_PLANT_REPORT", label: "Tape Plant Report" },
  { value: "LOOM_CHANGEOVER", label: "Loom Changeover Sheet" },
  { value: "LOOM_READING_SHEET", label: "2-Hour Loom Reading Sheet" },
  { value: "LOOM_ROLL_CUTTING", label: "Loom Roll Cutting Report" },
  { value: "LOOM_ROLL_STOCK", label: "Loom Roll Stock Report" },
  { value: "LAM_ROLL_STOCK", label: "Lam Roll Stock Report" },
  { value: "PRINTED_ROLL_STOCK", label: "Printed Roll Stock Report" },
  { value: "PRODUCTION_STOCK", label: "Production Stock Report" },
  { value: "LOOM_PRODUCTION_REPORT", label: "Loom Production Report" },
  { value: "LOOM_SUMMARY", label: "Loom Summary Report" },
  { value: "DAILY_PRODUCTION", label: "Daily Production Report" },
  { value: "WASTAGE_REPORT", label: "Wastage Report" },
  { value: "PRODUCTION_SUMMARY", label: "Production Summary" },
  { value: "ROLL_TRACE_TRAVELER", label: "Roll Process Traveler" },
  { value: "RP_WASTAGE_COLLECTION", label: "RP Wastage Collection" },
  { value: "RP_PRODUCTION_REPORT", label: "RP Production Report" },
  { value: "DATA_CENTRE_MASTER", label: "Data Centre Master Sheet" },
] as const;

export type DocumentTypeCode = (typeof DOCUMENT_TYPES)[number]["value"];

export type DocumentChannel = "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF";

export interface IssueDocumentDescriptor {
  baseRef: string;
  sourceModule: string;
  docType: string;
  title: string;
  businessDate?: string | null;
  shiftName?: string | null;
  machineNo?: string | null;
  referenceTag?: string | null;
  sourceEntityId?: string | null;
  sourceUrl?: string | null;
  summarySnapshot?: Record<string, unknown> | null;
}

const MODULE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  DOCUMENT_SOURCE_MODULES.map((m) => [m.value, m.label])
);

const DOC_TYPE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  DOCUMENT_TYPES.map((t) => [t.value, t.label])
);

export function getSourceModuleLabel(mod?: string | null): string {
  if (!mod) return "Unknown";
  return MODULE_LABEL_MAP[mod] || mod.replace(/_/g, " ");
}

export function getDocumentTypeLabel(docType?: string | null): string {
  if (!docType) return "Document";
  return DOC_TYPE_LABEL_MAP[docType] || docType.replace(/_/g, " ");
}

/**
 * Strips any existing -R01 / -R02 suffix and normalizes a logical base document reference.
 */
export function sanitizeBaseRef(raw: string): string {
  const withoutRev = String(raw || "")
    .trim()
    .replace(/-R\d{2,}$/i, "");
  const cleaned = withoutRev
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (cleaned || "DOC").slice(0, 96);
}

/**
 * Formats an authoritative revisioned Doc Ref (`<BASE_REF>-R01`, `<BASE_REF>-R02`, ...).
 */
export function formatRevisionedDocRef(baseRef: string, revision: number): string {
  const cleanBase = sanitizeBaseRef(baseRef);
  const revNum = Math.max(1, Math.floor(Number(revision) || 1));
  return `${cleanBase}-R${String(revNum).padStart(2, "0")}`;
}

/**
 * Bounds and sanitizes summary snapshot metadata before saving to Postgres
 * so IssuedDocument rows remain lean regardless of scale.
 */
export function sanitizeSummarySnapshot(
  raw: unknown
): Record<string, string | number | boolean | null> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const out: Record<string, string | number | boolean | null> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 24);

  for (const [key, val] of entries) {
    const cleanKey = key.trim().slice(0, 48);
    if (!cleanKey) continue;

    if (val === null || val === undefined) {
      out[cleanKey] = null;
    } else if (typeof val === "number") {
      out[cleanKey] = Number.isFinite(val) ? Number(val.toFixed(3)) : null;
    } else if (typeof val === "boolean") {
      out[cleanKey] = val;
    } else if (typeof val === "string") {
      if (val.startsWith("data:")) continue;
      out[cleanKey] = val.trim().slice(0, 240);
    } else {
      const serialized = JSON.stringify(val);
      if (serialized && serialized.length <= 240) {
        out[cleanKey] = serialized;
      }
    }
  }

  if (Object.keys(out).length === 0) return null;

  const serializedTotal = JSON.stringify(out);
  if (serializedTotal.length > 6000) {
    return { truncated: true, keysCount: Object.keys(out).length };
  }

  return out;
}

export function compactDateToken(date?: string | null): string {
  const raw = date || new Date().toISOString().slice(0, 10);
  return raw.replace(/[^a-zA-Z0-9]/g, "");
}

export function compactShiftToken(shiftName?: string | null): string {
  return (shiftName || "SHIFT").toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9-]/g, "");
}
