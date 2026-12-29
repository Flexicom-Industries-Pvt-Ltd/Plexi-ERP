"use client";

import { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Download, Smartphone, CheckCircle, X } from "lucide-react";
import Image from "next/image";
import {
  isAndroidDevice,
  isAndroidNativeApp,
  isElectron,
  isMobileOrIos,
} from "@/lib/pwa/pwa-utils";

interface MobileApkDownloadButtonProps {
  variant?: "minimal" | "sidebar";
  className?: string;
}

export function MobileApkDownloadButton({
  variant = "minimal",
  className = "",
}: MobileApkDownloadButtonProps) {
  const [mounted, setMounted] = useState(false);
  const [showButton, setShowButton] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    setMounted(true);
    const { isMobile } = isMobileOrIos();
    const android = isAndroidDevice();
    const nativeApk = isAndroidNativeApp();
    const inElectron = isElectron();
    setShowButton((android || isMobile) && !nativeApk && !inElectron);
  }, []);

  const closeModal = useCallback(() => {
    setIsModalOpen(false);
    setIsDownloading(false);
  }, []);

  if (!mounted || !showButton) {
    return null;
  }

  const handleDirectDownload = () => {
    setIsDownloading(true);
    const link = document.createElement("a");
    link.href = "/api/mobile/download";
    link.setAttribute("download", "Plexi-ERP.apk");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => {
      setIsDownloading(false);
    }, 1800);
  };

  const modalContent =
    isModalOpen && typeof document !== "undefined" ? (
      <div
        className="fixed inset-0 z-[99999] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={closeModal}
      >
        <div
          className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-5 relative z-[100000]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between">
            <div className="flex items-center space-x-3">
              <div className="bg-slate-50 p-1.5 rounded-xl border border-slate-200/80 h-12 w-12 flex items-center justify-center">
                <Image
                  src="/icon-192x192.png"
                  alt="Plexi ERP Logo"
                  width={40}
                  height={40}
                  className="object-contain"
                />
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-900 tracking-tight">
                  Plexi ERP for Android
                </h3>
                <p className="text-xs text-slate-500">
                  Unified factory app for phones &amp; floor tablets
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={closeModal}
              className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2.5 text-xs text-slate-600 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/60">
            <div className="flex items-start gap-2.5">
              <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong className="text-slate-900 font-semibold">Same App Across Phones &amp; Tablets:</strong> Automatic device registration into Superadmin Device Control.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong className="text-slate-900 font-semibold">Remote Kiosk Lock Support:</strong> Supports 1-click single-app floor lock from Superadmin Settings.
              </span>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={closeModal}
              className="h-9 px-4 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleDirectDownload}
              disabled={isDownloading}
              className="h-9 px-4 text-xs font-semibold bg-sky-500 hover:bg-sky-600 text-white flex items-center gap-1.5 shadow-sm"
            >
              <Download className="h-4 w-4" />
              <span>{isDownloading ? "Downloading APK..." : "Download App (.apk)"}</span>
            </Button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <>
      {variant === "minimal" && (
        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className={`inline-flex lg:hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50/80 hover:bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 cursor-pointer ${className}`}
          title="Download Plexi ERP Android App (.apk)"
        >
          <Smartphone className="h-3.5 w-3.5 text-sky-600" />
          <span>Install APK</span>
        </button>
      )}
      {variant === "sidebar" && (
        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className={`flex md:hidden items-center gap-2.5 w-full px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100/80 border border-slate-200/60 rounded-lg ${className}`}
        >
          <Smartphone className="h-3.5 w-3.5 text-sky-600" />
          <div className="flex flex-col text-left truncate">
            <span className="font-semibold text-slate-900 leading-tight">Android App</span>
            <span className="text-[10px] text-slate-500 leading-tight">Install (.apk)</span>
          </div>
          <Download className="h-3 w-3 text-slate-400 ml-auto shrink-0" />
        </button>
      )}
      {modalContent && createPortal(modalContent, document.body)}
    </>
  );
}
