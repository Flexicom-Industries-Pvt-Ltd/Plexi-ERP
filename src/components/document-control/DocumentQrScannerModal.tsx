"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, Upload, X, AlertCircle, Loader2 } from "lucide-react";
import jsQR from "jsqr";
import {
  ParsedScannedQr,
  parseScannedQrPayload,
} from "@/lib/document-control/qr-helper";

interface DocumentQrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (parsed: ParsedScannedQr, rawText: string) => void;
}

export function DocumentQrScannerModal({
  open,
  onClose,
  onDetected,
}: DocumentQrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handledRef = useRef<boolean>(false);

  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState("");

  useEffect(() => {
    if (!open) return;

    handledRef.current = false;
    setCameraError(null);
    setStartingCamera(true);
    let cancelled = false;
    let rafId = 0;
    let lastScanMs = 0;

    const stopStream = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const handleRawDetection = (raw: string) => {
      if (handledRef.current || cancelled) return;
      const parsed = parseScannedQrPayload(raw);
      if (!parsed) return;
      handledRef.current = true;
      stopStream();
      onDetected(parsed, raw);
    };

    const start = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setStartingCamera(false);
        setCameraError(
          "Camera API unavailable in this browser context. Upload a QR screenshot or type Doc Ref below."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setStartingCamera(false);

        const tick = (ts: number) => {
          if (cancelled || handledRef.current) return;
          if (ts - lastScanMs >= 160 && video.readyState >= 2) {
            lastScanMs = ts;
            const canvas = canvasRef.current;
            if (canvas && video.videoWidth > 0 && video.videoHeight > 0) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: "attemptBoth",
                });
                if (code?.data) {
                  handleRawDetection(code.data);
                  return;
                }
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      } catch (err: any) {
        if (cancelled) return;
        setStartingCamera(false);
        setCameraError(
          err?.name === "NotAllowedError"
            ? "Camera permission denied. Allow camera access or upload a QR image below."
            : "No active camera detected on this device. Upload a QR image or enter Doc Ref below."
        );
      }
    };

    void start();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, onDetected]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);

    const imgUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Invalid image"));
        img.src = imgUrl;
      });

      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unsupported");
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "attemptBoth",
      });
      if (!decoded?.data) {
        setCameraError("No readable QR code found in that image. Try cropping closer to the QR.");
        return;
      }
      const parsed = parseScannedQrPayload(decoded.data);
      if (!parsed) {
        setCameraError(`QR recognized ("${decoded.data.slice(0, 40)}"), but it is not a Plexi-ERP Doc Ref.`);
        return;
      }
      onDetected(parsed, decoded.data);
    } catch {
      setCameraError("Could not decode QR from that image.");
    } finally {
      URL.revokeObjectURL(imgUrl);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseScannedQrPayload(manualInput);
    if (!parsed) {
      setCameraError("Enter a valid Doc Ref or verification URL.");
      return;
    }
    onDetected(parsed, manualInput.trim());
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-slate-900" />
            <h3 className="text-sm font-bold text-slate-900">
              Scan Document QR Code
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {/* Live Camera Viewport */}
          <div className="relative rounded-lg overflow-hidden bg-slate-900 aspect-video flex items-center justify-center border border-slate-800">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />

            {!cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-44 h-44 border-2 border-emerald-400/85 rounded-xl shadow-[0_0_0_9999px_rgba(15,23,42,0.38)]" />
              </div>
            )}

            {startingCamera && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 text-white text-xs gap-2">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Starting camera...</span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-slate-200 p-4 text-center text-xs gap-2">
                <AlertCircle className="h-5 w-5 text-amber-400" />
                <p>{cameraError}</p>
              </div>
            )}
          </div>

          {/* Upload QR Screenshot Fallback */}
          <div className="flex items-center justify-between gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload QR Photo / Screenshot</span>
            </button>
          </div>

          {/* Paste URL or Doc Ref Fallback */}
          <form onSubmit={handleManualSubmit} className="flex items-center gap-2 pt-1 border-t border-slate-100">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Or paste QR URL / Doc Ref..."
              className="flex-1 h-8 px-2.5 text-xs font-mono border border-slate-200 rounded-md focus:outline-none focus:border-slate-400"
            />
            <button
              type="submit"
              className="h-8 px-3 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
            >
              Verify
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
