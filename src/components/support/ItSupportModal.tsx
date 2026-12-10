"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  Mail,
  Phone,
  Send,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<TicketConfirmation | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (defaultName && !reporterName) setReporterName(defaultName);
    if (defaultEmail && !reporterEmail) setReporterEmail(defaultEmail);

    if (!meta) {
      fetch("/api/public/auth-support")
        .then((r) => r.json())
        .then((json) => {
          if (json?.success && json.data) setMeta(json.data);
        })
        .catch(() => {});
    }
  }, [open, defaultName, defaultEmail, reporterName, reporterEmail, meta]);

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
      return;
    }

    if (!ALLOWED_MIME.has(candidate.type)) {
      setErrorMsg("Only PNG, JPEG, or WebP images are supported.");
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

  const resetForm = () => {
    setSubject("");
    setMessage("");
    attachFile(null);
    setResult(null);
    setErrorMsg(null);
  };

  const handleClose = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      setTimeout(() => {
        setResult(null);
        setErrorMsg(null);
      }, 150);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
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
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error?.message || "Failed to send support ticket.");
      }
      setResult(json.data as TicketConfirmation);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to send support ticket."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-md" onPaste={handlePaste}>
        <DialogHeader>
          <DialogTitle className="text-base">IT Support Desk</DialogTitle>
          <DialogDescription className="text-xs">
            Send an issue report or screenshot directly to the IT team. Replies go straight to your email.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 pt-1 text-xs">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>Ticket {result.ticketRef} Submitted</span>
              </div>
              <p className="text-emerald-800 leading-relaxed">
                {result.deliveredByEmail
                  ? `Sent to ${result.recipientEmail} with Reply-To set to your email address.`
                  : "Recorded in the IT audit log. Contact IT Support directly if urgent."}
              </p>
            </div>

            {(result.recipientEmail || result.supportPhone) && (
              <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-1 text-[11px] text-muted-foreground">
                {result.recipientEmail && (
                  <div className="flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 text-primary" />
                    <span>{result.recipientEmail}</span>
                  </div>
                )}
                {result.supportPhone && (
                  <div className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-primary" />
                    <span>{result.supportPhone}</span>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetForm}
              >
                New Ticket
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleClose(false)}
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3 text-xs pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium text-foreground mb-1">
                  Your Name *
                </label>
                <Input
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  placeholder="Full name"
                  required
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-foreground mb-1">
                  Your Email (Reply-To) *
                </label>
                <Input
                  type="email"
                  value={reporterEmail}
                  onChange={(e) => setReporterEmail(e.target.value)}
                  placeholder="you@flexicom.com"
                  required
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-foreground mb-1">
                Subject *
              </label>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Unable to sign in / Gate screen error"
                required
                className="h-8 text-xs"
              />
            </div>

            <div>
              <label className="block font-medium text-foreground mb-1">
                Details *
              </label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe what happened..."
                required
                rows={3}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs shadow-2xs placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary resize-none"
              />
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => attachFile(e.target.files?.[0] || null)}
                className="hidden"
              />

              {previewUrl && file ? (
                <div className="flex items-center justify-between gap-2.5 rounded-lg border border-border bg-muted/30 p-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={previewUrl}
                      alt="Attached screenshot"
                      className="h-10 w-10 rounded object-cover border border-border shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-foreground truncate">
                        {file.name}
                      </p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {(file.size / 1024).toFixed(0)} KB
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => attachFile(null)}
                    className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Remove screenshot"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 rounded-lg border border-dashed border-border/80 bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors cursor-pointer"
                >
                  <ImagePlus className="h-4 w-4 text-primary" />
                  <span>Attach or paste screenshot (PNG/JPEG/WebP, max 3 MB)</span>
                </button>
              )}
            </div>

            {(meta?.supportEmail || meta?.supportPhone) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground pt-0.5">
                {meta.supportEmail && <span>To: {meta.supportEmail}</span>}
                {meta.supportPhone && <span>Desk: {meta.supportPhone}</span>}
              </div>
            )}

            {errorMsg && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <DialogFooter className="pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleClose(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={submitting}
                className="gap-1.5"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    Send to IT
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
