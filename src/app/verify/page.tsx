"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Camera, ShieldCheck, ArrowRight } from "lucide-react";
import { DocumentQrScannerModal } from "@/components/document-control/DocumentQrScannerModal";
import { buildDocumentVerifyPath } from "@/lib/document-control/qr-helper";

export default function PublicVerifyLookupPage() {
  const router = useRouter();
  const [docRef, setDocRef] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRef = docRef.trim().toUpperCase();
    if (!cleanRef) return;
    const qs = authCode.trim() ? `?code=${encodeURIComponent(authCode.trim().toUpperCase())}` : "";
    router.push(`/verify/${encodeURIComponent(cleanRef)}${qs}`);
  };

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-10 px-4">
      <div className="max-w-md w-full mx-auto bg-white border border-slate-200 rounded-2xl shadow-xs p-6 space-y-5">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="Flexicom Industries"
            className="h-10 w-auto rounded bg-white p-1 border border-slate-200"
          />
          <div>
            <h1 className="text-base font-extrabold text-slate-900">
              Document Verification Portal
            </h1>
            <p className="text-xs text-slate-500">
              Flexicom Industries Pvt. Ltd.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Camera className="h-4 w-4" />
          <span>Scan Document QR Code</span>
        </button>

        <div className="relative text-center">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200" />
          </div>
          <span className="relative bg-white px-2 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
            Or enter printed details
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Document Reference (Doc Ref) *
            </label>
            <input
              type="text"
              value={docRef}
              onChange={(e) => setDocRef(e.target.value)}
              placeholder="e.g. TPS-20261209-A-R01"
              required
              className="w-full h-9 px-3 font-mono uppercase border border-slate-200 rounded-md focus:outline-none focus:border-slate-400"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Auth Code (CHK-...)
            </label>
            <input
              type="text"
              value={authCode}
              onChange={(e) => setAuthCode(e.target.value)}
              placeholder="e.g. CHK-9F4A2C1B"
              className="w-full h-9 px-3 font-mono uppercase border border-slate-200 rounded-md focus:outline-none focus:border-slate-400"
            />
          </div>
          <button
            type="submit"
            className="w-full h-9 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            <span>Check Authenticity</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>

        <div className="pt-2 border-t border-slate-100 text-center text-[11px] text-slate-500">
          Internal staff?{" "}
          <Link href="/dashboard/documents" className="font-semibold text-slate-900 hover:underline">
            Go to Document Control
          </Link>
        </div>
      </div>

      <DocumentQrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(parsed) => {
          setScannerOpen(false);
          router.push(buildDocumentVerifyPath(parsed.docRef, parsed.sig));
        }}
      />
    </main>
  );
}
