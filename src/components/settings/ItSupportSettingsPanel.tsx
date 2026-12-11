"use client";

import React, { useEffect, useState } from "react";
import { HeadphonesIcon, Info, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { extractApiError, unwrapApiData } from "@/lib/api-client-utils";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

export function ItSupportSettingsPanel() {
  const { canUpdate } = useModulePermissions("SETTINGS");
  const [supportEmail, setSupportEmail] = useState("");
  const [supportPhone, setSupportPhone] = useState("");
  const [smtpEnabled, setSmtpEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/settings/support", { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, json: await r.json() }))
      .then(({ ok, json }) => {
        if (!active || !ok) return;
        const d = unwrapApiData<any>(json);
        if (!d) return;
        setSupportEmail(d.supportEmail || "");
        setSupportPhone(d.supportPhone || "");
        setSmtpEnabled(Boolean(d.smtpEnabled));
      })
      .catch(() => {
        if (active) toast.error("Failed to load IT Support Desk settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings/support", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supportEmail: supportEmail.trim(),
          supportPhone: supportPhone.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to save support contact."));
      }
      const d = unwrapApiData<any>(json);
      setSupportEmail(d?.supportEmail || "");
      setSupportPhone(d?.supportPhone || "");
      toast.success("IT Support Desk settings saved cleanly.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Card className="p-8 text-center text-xs text-muted-foreground border-border/60">
        Loading IT Support Desk settings...
      </Card>
    );
  }

  return (
    <form onSubmit={handleSave}>
      <Card className="border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-slate-100 border border-slate-200 p-2 text-slate-700 shrink-0">
              <HeadphonesIcon className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                IT Support Desk Recipient
              </h2>
              <p className="text-xs text-muted-foreground">
                Destination mailbox and phone desk for tickets raised from Login and the top ERP header bar.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              smtpEnabled
                ? "bg-emerald-500/10 text-emerald-700"
                : "bg-amber-500/10 text-amber-700"
            }`}
          >
            {smtpEnabled ? "SMTP Delivery Active" : "Audit-Log Only (Enable SMTP to email)"}
          </span>
        </div>

        <fieldset disabled={!canUpdate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-0 p-0 m-0">
          <div>
            <label className="block font-medium text-foreground mb-1">
              IT Team Recipient Email
            </label>
            <Input
              type="email"
              value={supportEmail}
              onChange={(e) => setSupportEmail(e.target.value)}
              placeholder="it-support@flexicom.com"
              className="h-9 text-xs"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1">
              IT Desk Phone / Intercom
            </label>
            <Input
              value={supportPhone}
              onChange={(e) => setSupportPhone(e.target.value)}
              placeholder="+91 98XXX XXXXX / Ext 101"
              className="h-9 text-xs"
            />
          </div>
        </fieldset>

        <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/25 p-3 text-[11px] text-muted-foreground leading-relaxed">
          <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <div>
            Support tickets are sent <strong className="text-foreground">From</strong> your authenticated system SMTP address to preserve SPF/DKIM deliverability, with <strong className="text-foreground">Reply-To</strong> set automatically to the submitting user&apos;s email.
          </div>
        </div>

        {canUpdate && (
          <div className="flex justify-end pt-2 border-t border-border/50">
            <Button type="submit" size="sm" disabled={saving} className="h-9 px-4 text-xs bg-slate-900 hover:bg-slate-800 text-white cursor-pointer">
              {saving ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                </span>
              ) : (
                "Save IT Support Settings"
              )}
            </Button>
          </div>
        )}
      </Card>
    </form>
  );
}
