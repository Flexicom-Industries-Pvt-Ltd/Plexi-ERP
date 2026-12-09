import React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  ShieldX,
  ArrowLeft,
  ExternalLink,
  KeyRound,
  FileText,
  Clock,
  UserCheck,
  Tag,
} from "lucide-react";
import { DocumentControlService } from "@/services/document-control.service";
import {
  getDocumentTypeLabel,
  getSourceModuleLabel,
} from "@/lib/document-control/document-registry";

export const dynamic = "force-dynamic";

function formatIstTimestamp(dt?: Date | string | null): string {
  if (!dt) return "—";
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatKey(k: string): string {
  return k
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function PublicDocumentVerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ docRef: string }>;
  searchParams: Promise<{ s?: string; sig?: string; code?: string }>;
}) {
  const { docRef } = await params;
  const sp = await searchParams;
  const decodedRef = decodeURIComponent(docRef);
  const sig = sp.s?.trim() || sp.sig?.trim() || null;
  const code = sp.code?.trim() || null;

  const result = await DocumentControlService.verifyPublicDocument(decodedRef, sig, {
    authCodeInput: code,
  });

  const doc = result.found ? result.document : null;
  const snapshotEntries =
    doc?.summarySnapshot && typeof doc.summarySnapshot === "object"
      ? Object.entries(doc.summarySnapshot as Record<string, unknown>)
      : [];

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 py-8 px-4">
      <div className="max-w-2xl mx-auto space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Flexicom Industries"
              className="h-9 w-auto rounded bg-white p-1 border border-slate-200"
            />
            <div>
              <div className="text-sm font-extrabold tracking-tight text-slate-900">
                FLEXICOM INDUSTRIES PVT. LTD.
              </div>
              <div className="text-xs text-slate-500">
                Official Document Authenticity Verification
              </div>
            </div>
          </div>
          <Link
            href="/verify"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Verify Another
          </Link>
        </div>

        {/* Verdict Banner */}
        {!result.found || !doc ? (
          <div className="bg-white border-2 border-rose-300 rounded-xl p-6 text-center space-y-3 shadow-xs">
            <div className="mx-auto w-12 h-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center">
              <ShieldX className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-extrabold text-rose-900">
              Document Not Found
            </h1>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Reference <span className="font-mono font-bold text-slate-900">{decodedRef}</span> does not match any official document issued by Flexicom ERP. Do not rely on an unregistered or offline copy.
            </p>
          </div>
        ) : result.verdict === "INVALID_SIGNATURE" ? (
          <div className="bg-white border-2 border-amber-300 rounded-xl p-6 space-y-4 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-full bg-amber-100 text-amber-700 shrink-0">
                <KeyRound className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-base font-extrabold text-amber-950">
                  {result.hasProvidedToken
                    ? "Invalid Verification Signature"
                    : "Verification Code Required"}
                </h1>
                <p className="text-xs text-slate-600">
                  {result.hasProvidedToken
                    ? "The QR signature or Auth Code provided does not match the server cryptographic record. The document link may have been altered or copied incorrectly."
                    : `Document ${doc.docRef} exists, but full details require scanning the official QR code or entering the Auth Code (CHK-...) printed in the document footer.`}
                </p>
              </div>
            </div>

            <form method="GET" className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100">
              <input
                type="text"
                name="code"
                defaultValue={code || ""}
                placeholder="Enter printed Auth Code (e.g. CHK-9F4A2C1B)"
                required
                className="flex-1 h-9 px-3 text-xs font-mono uppercase border border-slate-300 rounded-md bg-white"
              />
              <button
                type="submit"
                className="h-9 px-4 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                Verify Auth Code
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Primary Authentic / Superseded / Retracted Status Card */}
            {result.verdict === "AUTHENTIC" && (
              <div className="bg-emerald-50 border-2 border-emerald-400 rounded-xl p-5 flex items-start gap-3 shadow-xs">
                <CheckCircle2 className="h-6 w-6 text-emerald-700 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-emerald-950">
                      AUTHENTIC ISSUED DOCUMENT
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-200/80 text-emerald-900">
                      Latest Revision (R{String(doc.revision).padStart(2, "0")})
                    </span>
                  </div>
                  <p className="text-xs text-emerald-900">
                    Cryptographic signature verified against central Flexicom ERP records. Compare the server-recorded details below against your printed/PDF copy.
                  </p>
                </div>
              </div>
            )}

            {result.verdict === "SUPERSEDED" && (
              <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-5 flex items-start gap-3 shadow-xs">
                <AlertTriangle className="h-6 w-6 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-amber-950">
                      VALID SIGNATURE — SUPERSEDED REVISION
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-200 text-amber-900">
                      Revision R{String(doc.revision).padStart(2, "0")}
                    </span>
                  </div>
                  <p className="text-xs text-amber-900">
                    This copy is authentic, but a newer revision{" "}
                    <strong className="font-mono">{doc.latestRevision?.docRef}</strong> (Rev{" "}
                    {doc.latestRevision?.revision}) was issued on{" "}
                    <strong>{formatIstTimestamp(doc.latestRevision?.issuedAt)}</strong>. Confirm with the sender that you hold the latest version.
                  </p>
                </div>
              </div>
            )}

            {result.verdict === "RETRACTED" && (
              <div className="bg-rose-50 border-2 border-rose-500 rounded-xl p-5 flex items-start gap-3 shadow-xs">
                <ShieldAlert className="h-6 w-6 text-rose-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-extrabold text-rose-950">
                      RETRACTED / VOID DOCUMENT — DO NOT ACCEPT
                    </span>
                  </div>
                  <p className="text-xs text-rose-900">
                    Revoked by <strong>{doc.retractedByName || "Authorized User"}</strong> on{" "}
                    <strong>{formatIstTimestamp(doc.retractedAt)}</strong>
                    {doc.retractReason ? ` — Reason: "${doc.retractReason}"` : "."}
                  </p>
                </div>
              </div>
            )}

            {/* Official Server Record Details */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-sm font-extrabold text-slate-900">
                    {doc.docRef}
                  </div>
                  <div className="text-xs font-semibold text-slate-700 mt-0.5">
                    {doc.title}
                  </div>
                </div>
                <div className="text-left sm:text-right">
                  {doc.authCode && (
                    <div className="text-[11px] font-mono font-bold text-slate-800 bg-white border border-slate-200 px-2.5 py-1 rounded-md inline-block">
                      {doc.authCode}
                    </div>
                  )}
                  {doc.contentHashPrefix && (
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                      SHA-256: {doc.contentHashPrefix}
                    </div>
                  )}
                </div>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <FileText className="h-3 w-3" /> Module &amp; Type
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">
                    {getSourceModuleLabel(doc.sourceModule)}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {getDocumentTypeLabel(doc.docType)} ({doc.channel})
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <UserCheck className="h-3 w-3" /> Issued By
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">
                    {doc.issuedByName || "Authorized ERP User"}
                  </div>
                  <div className="text-[11px] text-slate-600 flex items-center gap-1">
                    <Clock className="h-3 w-3 text-slate-400" />
                    {formatIstTimestamp(doc.issuedAt)} IST
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Tag className="h-3 w-3" /> Reference / Machine
                  </div>
                  <div className="font-mono font-semibold text-slate-900 mt-1">
                    {doc.referenceTag || "—"}
                  </div>
                  {doc.machineNo && (
                    <div className="text-[11px] text-slate-600">
                      Machine: {doc.machineNo}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Business Date / Shift
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">
                    {doc.businessDate || "—"}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {doc.shiftName || "All Shifts"}
                  </div>
                </div>
              </div>

              {snapshotEntries.length > 0 && (
                <div className="border-t border-slate-200 px-5 py-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Server-Recorded Snapshot Figures (Tamper Cross-Check)
                  </div>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <tbody className="divide-y divide-slate-100">
                        {snapshotEntries.map(([k, v]) => (
                          <tr key={k}>
                            <td className="px-3 py-2 bg-slate-50 font-medium text-slate-600 w-2/5">
                              {formatKey(k)}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                              {String(v ?? "—")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  Authorized Flexicom staff?
                </span>
                <Link
                  href={`/dashboard/documents?ref=${encodeURIComponent(doc.docRef)}`}
                  className="inline-flex items-center gap-1.5 font-semibold text-slate-900 hover:underline"
                >
                  <span>Open in Document Control</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
