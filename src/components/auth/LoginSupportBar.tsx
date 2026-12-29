"use client";

import { useState } from "react";
import Link from "next/link";
import { HeadphonesIcon, QrCode } from "lucide-react";
import { ItSupportModal } from "@/components/support/ItSupportModal";
import { DesktopDownloadButton } from "@/components/desktop/DesktopDownloadButton";
import { MobileApkDownloadButton } from "@/components/desktop/MobileApkDownloadButton";

export function LoginSupportBar() {
  const [open, setOpen] = useState(false);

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
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 hover:text-primary transition-colors cursor-pointer"
        >
          <HeadphonesIcon className="h-4 w-4" />
          <span>IT Support</span>
        </button>
        <DesktopDownloadButton variant="minimal" />
        <MobileApkDownloadButton variant="minimal" />
      </div>

      <ItSupportModal open={open} onOpenChange={setOpen} pageUrl="/auth/login" />
    </>
  );
}
