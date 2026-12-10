"use client";

import { useState } from "react";
import Link from "next/link";
import { HeadphonesIcon, Mail, Phone, QrCode } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface SupportInfo {
  smtpEnabled: boolean;
  supportEmail: string;
  supportPhone: string;
}

export function LoginSupportBar() {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<SupportInfo | null>(null);
  const [loading, setLoading] = useState(false);

  const openSupport = async () => {
    setOpen(true);
    if (info) return;
    setLoading(true);
    try {
      const res = await fetch("/api/public/auth-support");
      const json = await res.json();
      if (json?.success && json.data) {
        setInfo(json.data);
      }
    } catch {
      setInfo({ smtpEnabled: false, supportEmail: "", supportPhone: "" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-3 text-xs sm:text-sm font-medium text-muted-foreground">
        <Link
          href="/verify"
          className="inline-flex items-center gap-1.5 hover:text-primary transition-colors"
        >
          <QrCode className="h-4 w-4" />
          <span>Verify Document</span>
        </Link>
        <div className="h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => void openSupport()}
          className="inline-flex items-center gap-1.5 hover:text-primary transition-colors cursor-pointer"
        >
          <HeadphonesIcon className="h-4 w-4" />
          <span>IT Support</span>
        </button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">IT &amp; System Support</DialogTitle>
            <DialogDescription className="text-xs">
              Contact your Flexicom ERP administrator for account onboarding, role access, or manual password resets.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 pt-1 text-xs">
            {loading ? (
              <p className="text-muted-foreground">Loading support contact...</p>
            ) : (
              <>
                <div className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
                  <Mail className="h-4 w-4 text-primary shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">Support Email</div>
                    <div className="font-medium text-foreground truncate">
                      {info?.supportEmail || "Contact your Plant System Admin"}
                    </div>
                  </div>
                </div>

                {info?.supportPhone && (
                  <div className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
                    <Phone className="h-4 w-4 text-primary shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] text-muted-foreground">Support Desk / Ext</div>
                      <div className="font-medium text-foreground">{info.supportPhone}</div>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Admins can manage users and configure SMTP settings inside{" "}
                  <strong>Settings → General Settings → Email &amp; SMTP</strong>.
                </p>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
