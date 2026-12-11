"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  Send,
  Server,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { extractApiError, unwrapApiData } from "@/lib/api-client-utils";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

interface SmtpFormState {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  hasPassword: boolean;
  clearPassword: boolean;
  fromName: string;
  fromEmail: string;
}

const DEFAULT_STATE: SmtpFormState = {
  enabled: false,
  host: "",
  port: 465,
  secure: true,
  user: "",
  pass: "",
  hasPassword: false,
  clearPassword: false,
  fromName: "Flexicom ERP",
  fromEmail: "",
};

export function SmtpSettingsPanel() {
  const { canUpdate } = useModulePermissions("SETTINGS");
  const [form, setForm] = useState<SmtpFormState>(DEFAULT_STATE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [testEmail, setTestEmail] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/settings/smtp", { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, json: await r.json() }))
      .then(({ ok, json }) => {
        if (!active || !ok) return;
        const d = unwrapApiData<any>(json);
        if (!d) return;
        setForm({
          enabled: Boolean(d.enabled),
          host: d.host || "",
          port: Number(d.port) || 465,
          secure: Boolean(d.secure),
          user: d.user || "",
          pass: "",
          hasPassword: Boolean(d.hasPassword),
          clearPassword: false,
          fromName: d.fromName || "Flexicom ERP",
          fromEmail: d.fromEmail || "",
        });
        if (d.supportEmail || d.user) {
          setTestEmail(d.supportEmail || d.user);
        }
      })
      .catch(() => {
        if (active) toast.error("Failed to load Email & SMTP settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const applyPreset = (
    preset: "hostinger" | "gmail" | "zoho-in" | "zoho-com"
  ) => {
    if (preset === "hostinger") {
      setForm((prev) => ({
        ...prev,
        host: "smtp.hostinger.com",
        port: 465,
        secure: true,
      }));
    } else if (preset === "zoho-in") {
      setForm((prev) => ({
        ...prev,
        host: "smtp.zoho.in",
        port: 465,
        secure: true,
      }));
    } else if (preset === "zoho-com") {
      setForm((prev) => ({
        ...prev,
        host: "smtp.zoho.com",
        port: 465,
        secure: true,
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
      }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.enabled) {
      if (!form.host.trim() || !form.user.trim() || !form.fromEmail.trim()) {
        toast.error("SMTP Host, Username, and From Email are required when enabling SMTP.");
        return;
      }
      if ((!form.hasPassword || form.clearPassword) && !form.pass.trim()) {
        toast.error("Enter an SMTP Password / App Password to enable outgoing mail.");
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch("/api/settings/smtp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: form.enabled,
          host: form.host.trim(),
          port: Number(form.port) || 587,
          secure: form.secure,
          user: form.user.trim(),
          pass: form.pass,
          clearPassword: form.clearPassword,
          fromName: form.fromName.trim(),
          fromEmail: form.fromEmail.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to save settings"));
      }
      const d = unwrapApiData<any>(json);
      if (!d) throw new Error("Unexpected empty response from server");
      setForm((prev) => ({
        ...prev,
        enabled: Boolean(d.enabled),
        hasPassword: Boolean(d.hasPassword),
        pass: "",
        clearPassword: false,
      }));
      toast.success("Email & SMTP settings saved cleanly.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    const target = testEmail.trim();
    if (!target) {
      toast.error("Enter a recipient email for the test.");
      return;
    }
    setTesting(true);
    try {
      const res = await fetch("/api/settings/smtp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ testEmail: target }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "SMTP test failed"));
      }
      toast.success(`Test email sent to ${target}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "SMTP test failed");
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <Card className="p-8 text-center text-xs text-muted-foreground border-border/60">
        Loading Email &amp; SMTP settings...
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <form onSubmit={handleSave} className="space-y-4">
        <Card className="border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div className="flex items-start gap-2.5">
              <div className="rounded-lg bg-slate-100 border border-slate-200 p-2 text-slate-700 shrink-0">
                <Server className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Outgoing Mail Server (SMTP)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Powers self-service Forgot Password reset links. Credentials are AES-256-GCM encrypted.
                </p>
              </div>
            </div>

            <label className={`inline-flex items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-1.5 text-xs font-medium shrink-0 ${canUpdate ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}>
              <input
                type="checkbox"
                disabled={!canUpdate}
                checked={form.enabled}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, enabled: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-primary"
              />
              <span>{form.enabled ? "SMTP Enabled" : "Enable SMTP"}</span>
            </label>
          </div>

          {/* Quick Presets & Settings Form */}
          <fieldset disabled={!canUpdate} className="space-y-4 border-0 p-0 m-0 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Quick presets:</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => applyPreset("hostinger")}
            >
              Hostinger Mail (465 SSL)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => applyPreset("gmail")}
            >
              Google Workspace / Gmail (587)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => applyPreset("zoho-in")}
            >
              Zoho Mail .in (465 SSL)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => applyPreset("zoho-com")}
            >
              Zoho Mail .com (465 SSL)
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
            <div className="sm:col-span-6">
              <label className="block font-medium text-foreground mb-1">
                SMTP Host
              </label>
              <Input
                value={form.host}
                onChange={(e) => setForm((p) => ({ ...p, host: e.target.value }))}
                placeholder="smtp.hostinger.com"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block font-medium text-foreground mb-1">Port</label>
              <Input
                type="number"
                value={form.port}
                onChange={(e) => {
                  const port = Number(e.target.value) || 587;
                  setForm((p) => ({ ...p, port, secure: port === 465 }));
                }}
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="sm:col-span-3 flex items-end">
              <label className="w-full h-9 inline-flex items-center gap-2 rounded-md border border-border/70 px-3 text-xs cursor-pointer bg-background">
                <input
                  type="checkbox"
                  checked={form.secure}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, secure: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>Use SSL/TLS</span>
              </label>
            </div>

            <div className="sm:col-span-6">
              <label className="block font-medium text-foreground mb-1">
                SMTP Username (Email ID)
              </label>
              <Input
                type="email"
                value={form.user}
                onChange={(e) => setForm((p) => ({ ...p, user: e.target.value }))}
                placeholder="erp@flexicom.com"
                className="h-9 text-xs"
              />
            </div>

            <div className="sm:col-span-6">
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-foreground">
                  SMTP Password / App Password
                </label>
                {form.hasPassword && !form.clearPassword && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                    <CheckCircle2 className="h-3 w-3" /> Saved
                  </span>
                )}
              </div>
              <div className="relative">
                <Input
                  type={showPass ? "text" : "password"}
                  value={form.pass}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      pass: e.target.value,
                      clearPassword: false,
                    }))
                  }
                  placeholder={
                    form.hasPassword && !form.clearPassword
                      ? "•••••••• (leave blank to keep existing)"
                      : "Enter SMTP password"
                  }
                  className="h-9 pr-9 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPass ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="sm:col-span-6">
              <label className="block font-medium text-foreground mb-1">
                From Name
              </label>
              <Input
                value={form.fromName}
                onChange={(e) => setForm((p) => ({ ...p, fromName: e.target.value }))}
                placeholder="Flexicom ERP"
                className="h-9 text-xs"
              />
            </div>

            <div className="sm:col-span-6">
              <label className="block font-medium text-foreground mb-1">
                From Email Address
              </label>
              <Input
                type="email"
                value={form.fromEmail}
                onChange={(e) => setForm((p) => ({ ...p, fromEmail: e.target.value }))}
                placeholder="noreply@flexicom.com"
                className="h-9 text-xs"
              />
            </div>
          </div>
          </fieldset>

          {canUpdate && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/50">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-muted-foreground shrink-0" />
                <Input
                  type="email"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="Test recipient email..."
                  className="h-8 w-56 text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testing || saving}
                  onClick={() => void handleSendTest()}
                  className="h-8 gap-1.5 text-xs"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send Test
                </Button>
              </div>

              <Button type="submit" size="sm" disabled={saving} className="h-9 px-4 text-xs bg-slate-900 hover:bg-slate-800 text-white cursor-pointer">
                {saving ? "Saving..." : "Save SMTP Settings"}
              </Button>
            </div>
          )}
        </Card>
      </form>
    </div>
  );
}
