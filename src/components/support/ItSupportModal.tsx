"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { extractApiError, unwrapApiData } from "@/lib/api-client-utils";

interface ItSupportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName?: string | null;
  defaultEmail?: string | null;
  pageUrl?: string;
}

interface SupportMeta {
  smtpEnabled: boolean;
  supportEmail: string;
  supportPhone: string;
}

interface TicketConfirmation {
  ticketRef: string;
  deliveredByEmail: boolean;
  recipientEmail: string;
  supportPhone: string;
  trackingUrl?: string;
  portalPersisted?: boolean;
  emailWarning?: string | null;
}

const MAX_BYTES = 3 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export function ItSupportModal({
  open,
  onOpenChange,
  defaultName,
  defaultEmail,
  pageUrl,
}: ItSupportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [meta, setMeta] = useState<SupportMeta | null>(null);

  const [reporterName, setReporterName] = useState(defaultName || "");
  const [reporterEmail, setReporterEmail] = useState(defaultEmail || "");
  const [editingSender, setEditingSender] = useState(
    !Boolean(defaultName && defaultEmail)
  );

  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewZoom, setPreviewZoom] = useState(false);

  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<TicketConfirmation | null>(null);

  useEffect(() => {
    if (!open) return;
    setMinimized(false);
    setErrorMsg(null);

    if (defaultName && !reporterName) setReporterName(defaultName);
    if (defaultEmail && !reporterEmail) setReporterEmail(defaultEmail);
    if (defaultName && defaultEmail) setEditingSender(false);

    let active = true;
    fetch("/api/public/auth-support", { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, json: await r.json() }))
      .then(({ ok, json }) => {
        if (!active || !ok) return;
        const d = unwrapApiData<SupportMeta>(json);
        if (d) setMeta(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, defaultName, defaultEmail, reporterName, reporterEmail]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (previewZoom) setPreviewZoom(false);
        else onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, previewZoom, onOpenChange]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const attachFile = (candidate: File | null) => {
    setErrorMsg(null);
    if (!candidate) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setFile(null);
      setPreviewUrl(null);
      setPreviewZoom(false);
      return;
    }
    if (!ALLOWED_MIME.has(candidate.type)) {
      setErrorMsg("Only PNG, JPEG, or WebP screenshots are supported.");
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setErrorMsg("Screenshot must be 3 MB or smaller.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(candidate);
    setPreviewUrl(URL.createObjectURL(candidate));
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const pasted = item.getAsFile();
        if (pasted) {
          attachFile(pasted);
          break;
        }
      }
    }
  };

  const handleDiscard = () => {
    setSubject("");
    setMessage("");
    attachFile(null);
    setResult(null);
    setErrorMsg(null);
    onOpenChange(false);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);

    if (!reporterName.trim() || !reporterEmail.trim()) {
      setEditingSender(true);
      setErrorMsg("Enter your name and reply email address.");
      return;
    }
    if (subject.trim().length < 3) {
      setErrorMsg("Enter a brief subject (at least 3 characters).");
      return;
    }
    if (message.trim().length < 10) {
      setErrorMsg("Describe the issue in at least 10 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("reporterName", reporterName.trim());
      fd.set("reporterEmail", reporterEmail.trim());
      fd.set("subject", subject.trim());
      fd.set("message", message.trim());
      fd.set(
        "pageUrl",
        pageUrl || (typeof window !== "undefined" ? window.location.pathname : "")
      );
      if (file) {
        fd.set("screenshot", file);
      }

      const res = await fetch("/api/public/support-ticket", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to send support ticket."));
      }

      const d = unwrapApiData<TicketConfirmation>(json);
      if (!d || (!d.deliveredByEmail && !d.portalPersisted)) {
        throw new Error(
          "Ticket could not be delivered because SMTP or Support Portal is unconfigured."
        );
      }

      setResult(d);
      setSubject("");
      setMessage("");
      attachFile(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const recipientLabel = meta?.supportEmail || "Unconfigured (Admin Setup Required)";
  const configWarning =
    meta && !meta.smtpEnabled
      ? "Mail delivery is not configured yet. Ask your System Admin to enable SMTP under Organization Settings → Email & SMTP."
      : meta && !meta.supportEmail
        ? "IT Support recipient email is not configured yet. Ask your System Admin to set it under Organization Settings → IT Support Desk."
        : null;

  // Expanded overlay when maximized
  const containerClass = minimized
    ? "fixed bottom-0 right-4 sm:right-6 z-50 w-72 rounded-t-xl border border-slate-300/80 bg-white shadow-[0_8px_28px_rgba(15,23,42,0.18)] overflow-hidden"
    : expanded
      ? "fixed inset-4 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 z-50 sm:w-[700px] sm:h-[580px] flex flex-col rounded-xl border border-slate-200 bg-white shadow-[0_24px_60px_rgba(15,23,42,0.24)] overflow-hidden"
      : "fixed inset-x-3 bottom-3 sm:inset-auto sm:bottom-0 sm:right-6 z-50 sm:w-[500px] flex flex-col rounded-xl sm:rounded-b-none sm:rounded-t-xl border border-slate-200/90 bg-white shadow-[0_14px_45px_rgba(15,23,42,0.2)] overflow-hidden";

  return (
    <>
      {expanded && !minimized && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/30 backdrop-blur-[1px]"
          onClick={() => setExpanded(false)}
        />
      )}

      <div className={containerClass} onPaste={handlePaste} role="dialog" aria-label="IT Support Compose">
        {/* Authentic Gmail-style Dark Title Bar */}
        <div
          onClick={() => minimized && setMinimized(false)}
          className={`flex items-center justify-between bg-[#1e293b] px-4 py-2.5 text-white select-none ${
            minimized ? "cursor-pointer" : ""
          }`}
        >
          <span className="text-[13px] font-medium tracking-tight truncate">
            {result
              ? `Sent • ${result.ticketRef}`
              : subject.trim()
                ? subject.trim()
                : "New Message — IT Support"}
          </span>

          <div
            className="flex items-center gap-1 text-slate-300 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                setMinimized((v) => !v);
                if (expanded) setExpanded(false);
              }}
              className="hidden sm:inline-flex h-6 w-6 items-center justify-center rounded hover:bg-white/10 hover:text-white cursor-pointer"
              title={minimized ? "Restore" : "Minimize"}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setMinimized(false);
                setExpanded((v) => !v);
              }}
              className="hidden sm:inline-flex h-6 w-6 items-center justify-center rounded hover:bg-white/10 hover:text-white cursor-pointer"
              title={expanded ? "Exit full view" : "Expand"}
            >
              {expanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-white/10 hover:text-white cursor-pointer"
              title="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Compose Body */}
        {!minimized && (
          result ? (
            <div className="p-6 flex-1 flex flex-col justify-between gap-4 text-xs bg-white">
              <div className="space-y-3">
                <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-emerald-950">
                      {result.portalPersisted ? `Ticket Logged (${result.ticketRef})` : `Message sent (${result.ticketRef})`}
                    </p>
                    <p className="text-xs text-emerald-800 leading-relaxed">
                      {result.deliveredByEmail
                        ? `Delivered to ${result.recipientEmail}. Replies from IT will arrive directly at ${reporterEmail}.`
                        : result.emailWarning || "Logged in IT Support Portal. Contact the support desk directly if urgent."}
                    </p>
                    {result.trackingUrl && (
                      <div className="pt-1.5">
                        <a
                          href={result.trackingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
                        >
                          Open Live Ticket Tracker &rarr;
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                {result.supportPhone && (
                  <p className="text-[11px] text-slate-500 px-1">
                    Urgent IT Desk: <span className="font-medium text-slate-700">{result.supportPhone}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setResult(null)}
                  className="h-8 text-xs text-slate-600"
                >
                  Compose Another
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  className="h-8 px-4 text-xs bg-[#0b57d0] hover:bg-[#0842a0] text-white"
                >
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 bg-white">
              {/* Hairline Envelope Rows */}
              <div className="divide-y divide-slate-100 text-[13px] shrink-0">
                {/* To Row */}
                <div className="flex items-center justify-between gap-2 px-4 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs text-slate-500 w-10 shrink-0">To</span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-800 truncate">
                      {recipientLabel}
                    </span>
                  </div>
                  {pageUrl && (
                    <span className="hidden sm:inline text-[11px] font-mono text-slate-400 truncate max-w-[140px]">
                      {pageUrl}
                    </span>
                  )}
                </div>

                {/* From (Reply-To) Row */}
                <div className="px-4 py-2">
                  {editingSender ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <span className="text-xs text-slate-500 w-10 shrink-0">From</span>
                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={reporterName}
                          onChange={(e) => setReporterName(e.target.value)}
                          placeholder="Your Name"
                          required
                          className="w-full border-0 bg-transparent p-0 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                        <input
                          type="email"
                          value={reporterEmail}
                          onChange={(e) => setReporterEmail(e.target.value)}
                          placeholder="your.email@flexicom.com"
                          required
                          className="w-full border-0 bg-transparent p-0 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs text-slate-500 w-10 shrink-0">From</span>
                        <span className="text-xs text-slate-700 truncate">
                          <span className="font-medium text-slate-900">{reporterName}</span>{" "}
                          <span className="text-slate-500">&lt;{reporterEmail}&gt;</span>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingSender(true)}
                        className="text-slate-400 hover:text-slate-700 p-0.5 shrink-0 cursor-pointer"
                        title="Change reply address"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Subject Row */}
                <div className="flex items-center gap-2.5 px-4 py-2">
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    required
                    className="w-full border-0 bg-transparent p-0 text-[13px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
              </div>

              {configWarning && (
                <div className="mx-4 mt-2.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 leading-relaxed">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{configWarning}</span>
                </div>
              )}

              {/* Clean Spacious Writing Area */}
              <div className="flex-1 flex flex-col px-4 pt-3 pb-2 min-h-0">
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  placeholder="Write your issue or paste a screenshot (Ctrl+V)..."
                  required
                  className={`w-full flex-1 border-0 bg-transparent p-0 text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none resize-none leading-relaxed ${
                    expanded ? "min-h-[300px]" : "min-h-[160px]"
                  }`}
                />

                {/* Inline Attachment Chip (Gmail style) */}
                {file && previewUrl && (
                  <div className="mt-2 pt-2">
                    <div className="inline-flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 max-w-full">
                      <button
                        type="button"
                        onClick={() => setPreviewZoom((z) => !z)}
                        className="flex items-center gap-2 min-w-0 cursor-pointer text-left"
                        title="Click to preview screenshot"
                      >
                        <img
                          src={previewUrl}
                          alt={file.name}
                          className="h-7 w-7 rounded object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-800 truncate max-w-[200px]">
                            {file.name}
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            {(file.size / 1024).toFixed(0)} KB
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => attachFile(null)}
                        className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                        title="Remove attachment"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                    {errorMsg}
                  </div>
                )}
              </div>

              {/* Hidden File Input */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => attachFile(e.target.files?.[0] || null)}
                className="hidden"
              />

              {/* Authentic Gmail Bottom Action Strip */}
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-slate-100 bg-slate-50/40 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] disabled:opacity-60 px-5 py-2 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Sending...
                      </>
                    ) : (
                      <>
                        <span>Send</span>
                        <Send className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={submitting}
                    className="inline-flex items-center justify-center h-8 w-8 rounded-full text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 transition-colors cursor-pointer"
                    title="Attach screenshot (PNG, JPEG, WebP)"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>

                  {meta?.supportPhone && (
                    <span className="hidden sm:inline text-[11px] text-slate-400 pl-1">
                      Desk: {meta.supportPhone}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleDiscard}
                  disabled={submitting}
                  className="inline-flex items-center justify-center h-8 w-8 rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-rose-600 transition-colors cursor-pointer"
                  title="Discard draft"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </form>
          )
        )}
      </div>

      {/* Lightbox preview when clicking attached screenshot thumbnail */}
      {previewZoom && previewUrl && (
        <div
          onClick={() => setPreviewZoom(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4 cursor-zoom-out"
        >
          <img
            src={previewUrl}
            alt={file?.name || "Screenshot preview"}
            className="max-h-[85vh] max-w-[90vw] rounded-lg shadow-2xl border border-white/10"
          />
        </div>
      )}
    </>
  );
}
