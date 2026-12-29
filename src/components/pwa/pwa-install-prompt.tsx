"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { X, Download, Share, PlusSquare, Smartphone, ShieldCheck } from "lucide-react";
import Image from "next/image";
import {
  isPwaStandalone,
  isPromptDismissed,
  markPromptDismissed,
  isMobileOrIos,
  isElectron,
  isAndroidNativeApp,
  isAndroidDevice,
} from "@/lib/pwa/pwa-utils";

export function PwaInstallPrompt() {
  const [isVisible, setIsVisible] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [downloadingApk, setDownloadingApk] = useState(false);

  useEffect(() => {
    const { isMobile: mobile, isIos: ios } = isMobileOrIos();
    const android = isAndroidDevice();
    setIsAndroid(android);

    if (
      isElectron() ||
      isAndroidNativeApp() ||
      isPromptDismissed()
    ) {
      return;
    }

    // Show APK prompt across ALL Android Phones & Tablets regardless of role/browser
    if (android) {
      setIsVisible(true);
      return;
    }

    // iOS fallback (Apple devices cannot install Android APKs)
    if (ios && mobile && !isPwaStandalone()) {
      setIsVisible(true);
    }
  }, []);

  const handleApkStarted = () => {
    setDownloadingApk(true);
    setTimeout(() => {
      setShowAndroidGuide(true);
      setDownloadingApk(false);
    }, 350);
  };

  const handleIosGuideOpen = () => {
    setShowIosGuide(true);
  };

  const handleDismiss = () => {
    markPromptDismissed();
    setIsVisible(false);
    setShowIosGuide(false);
    setShowAndroidGuide(false);
  };

  if (!isVisible && !showIosGuide && !showAndroidGuide) {
    return null;
  }

  return (
    <>
      {/* Android APK Post-Download 1-Tap Guide */}
      {showAndroidGuide && (
        <div className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-slate-900 text-white rounded-2xl border border-slate-800 shadow-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="h-5 w-5 text-sky-400" />
                <h3 className="font-bold text-sm tracking-tight text-slate-100">
                  Install Plexi-ERP App (.apk)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleDismiss}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300">
              <div className="bg-slate-800/70 p-3 rounded-xl border border-slate-700/60">
                <span className="font-semibold text-white block mb-1">1. Open Plexi-ERP.apk</span>
                Tap the downloaded <strong className="text-sky-400">Plexi-ERP.apk</strong> file in your Chrome downloads bar or notification shade.
              </div>
              <div className="bg-slate-800/70 p-3 rounded-xl border border-slate-700/60">
                <span className="font-semibold text-white block mb-1">2. Allow &amp; Install</span>
                If prompted once, enable <em>Allow from this source</em> and tap <strong className="text-emerald-400">Install</strong>, then open Plexi-ERP directly from your home screen.
              </div>
            </div>

            <div className="flex items-center gap-2">
              <a
                href="/api/mobile/download"
                download="Plexi-ERP.apk"
                onClick={handleApkStarted}
                className="flex-1 inline-flex items-center justify-center rounded-lg h-9 text-xs font-medium border border-slate-700 text-slate-200 hover:bg-slate-800"
              >
                Re-download APK
              </a>
              <Button
                type="button"
                onClick={handleDismiss}
                className="flex-1 bg-sky-500 hover:bg-sky-600 text-white font-semibold text-xs h-9"
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* iOS Step-by-Step Installation Modal */}
      {showIosGuide && (
        <div className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-slate-900 text-white rounded-2xl border border-slate-800 shadow-2xl max-w-sm w-full p-5 space-y-4 animate-in slide-in-from-bottom-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center space-x-2">
                <Smartphone className="h-5 w-5 text-sky-400" />
                <h3 className="font-bold text-sm tracking-tight text-slate-100">
                  Install Plexi ERP on iOS
                </h3>
              </div>
              <button
                type="button"
                onClick={handleDismiss}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300">
              <div className="flex items-start space-x-3 bg-slate-800/60 p-3 rounded-xl border border-slate-700/50">
                <div className="bg-blue-600/20 text-blue-400 p-2 rounded-lg shrink-0">
                  <Share className="h-4 w-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Step 1:</span> Tap the{" "}
                  <strong className="text-sky-400">Share</strong> button in Safari&apos;s bottom bar.
                </div>
              </div>

              <div className="flex items-start space-x-3 bg-slate-800/60 p-3 rounded-xl border border-slate-700/50">
                <div className="bg-sky-600/20 text-sky-400 p-2 rounded-lg shrink-0">
                  <PlusSquare className="h-4 w-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Step 2:</span> Select{" "}
                  <strong className="text-sky-400">&apos;Add to Home Screen&apos;</strong>.
                </div>
              </div>

              <div className="flex items-start space-x-3 bg-slate-800/60 p-3 rounded-xl border border-slate-700/50">
                <div className="bg-emerald-600/20 text-emerald-400 p-2 rounded-lg shrink-0">
                  <Download className="h-4 w-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Step 3:</span> Tap{" "}
                  <strong className="text-emerald-400">&apos;Add&apos;</strong> to finish.
                </div>
              </div>
            </div>

            <Button
              type="button"
              onClick={handleDismiss}
              className="w-full bg-sky-500 hover:bg-sky-600 text-white font-medium text-xs h-9"
            >
              Got it
            </Button>
          </div>
        </div>
      )}

      {/* Main Persistent Bottom Notification */}
      {isVisible && !showIosGuide && !showAndroidGuide && (
        <div className="fixed bottom-4 left-4 right-4 z-[9999] bg-slate-900/95 backdrop-blur-md text-white rounded-2xl border border-slate-800 shadow-2xl p-3.5 flex items-center justify-between gap-3 max-w-lg mx-auto animate-in slide-in-from-bottom-5">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="bg-white p-1 rounded-xl shrink-0 flex items-center justify-center overflow-hidden h-11 w-11 relative border border-slate-200/20 shadow-xs">
              <Image
                src="/icon-192x192.png"
                alt="Plexi ERP Logo"
                fill
                sizes="44px"
                className="object-contain p-1"
                priority
              />
            </div>
            <div className="truncate">
              <h4 className="font-bold text-xs sm:text-sm tracking-tight text-slate-100 truncate">
                {isAndroid ? "Install Plexi ERP App (.apk)" : "Install Plexi ERP"}
              </h4>
              <p className="text-[11px] text-slate-400 truncate">
                {isAndroid
                  ? "Official Android app for phones & factory tablets"
                  : "Add to home screen for fast native app"}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {isAndroid ? (
              <a
                href="/api/mobile/download"
                download="Plexi-ERP.apk"
                onClick={handleApkStarted}
                className="inline-flex items-center gap-1.5 bg-sky-500 hover:bg-sky-600 text-white font-semibold h-8 px-3.5 text-xs rounded-lg shadow-sm"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{downloadingApk ? "Downloading..." : "Download APK"}</span>
              </a>
            ) : (
              <Button
                type="button"
                onClick={handleIosGuideOpen}
                size="sm"
                className="bg-sky-500 hover:bg-sky-600 text-white font-semibold h-8 px-3.5 text-xs rounded-lg shadow-sm flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Install</span>
              </Button>
            )}
            <button
              type="button"
              onClick={handleDismiss}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
              aria-label="Dismiss installation prompt"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
