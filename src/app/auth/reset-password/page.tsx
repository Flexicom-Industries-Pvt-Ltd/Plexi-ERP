"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { extractApiError, unwrapApiData } from "@/lib/api-client-utils";

function ResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";

  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState<string>("");

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!token || token.trim().length < 32) {
      setChecking(false);
      setTokenValid(false);
      return;
    }

    let active = true;
    fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`, {
      cache: "no-store",
    })
      .then(async (r) => ({ ok: r.ok, json: await r.json() }))
      .then(({ ok, json }) => {
        if (!active || !ok) return;
        const d = unwrapApiData<{ valid?: boolean; maskedEmail?: string }>(json);
        setTokenValid(Boolean(d?.valid));
        setMaskedEmail(d?.maskedEmail || "");
      })
      .catch(() => {
        if (active) setTokenValid(false);
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirm) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to update password."));
      }
      router.push("/auth/login?reset=success");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update password."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-sm border-border/70 bg-white p-6 shadow-xs space-y-5">
      <div className="flex items-center gap-3">
        <Image
          src="/logo.png"
          alt="Flexicom ERP"
          width={36}
          height={36}
          className="h-9 w-9 object-contain"
        />
        <div>
          <h1 className="text-lg font-bold tracking-tight text-foreground">
            Set New Password
          </h1>
          <p className="text-xs text-muted-foreground">
            {maskedEmail
              ? `Account: ${maskedEmail}`
              : "Flexicom ERP Credential Reset"}
          </p>
        </div>
      </div>

      {checking ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Validating reset link...
        </div>
      ) : !tokenValid ? (
        <div className="space-y-4 text-xs">
          <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              This password reset link is invalid or has expired (links expire after 15 minutes or single use).
            </span>
          </div>
          <Link
            href="/auth/login"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-muted/40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1">
              New Password *
            </label>
            <div className="relative">
              <Lock className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-3" />
              <Input
                type={showPass ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                className="h-9 pl-9 pr-9 text-xs"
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

          <div>
            <label className="block font-medium text-foreground mb-1">
              Confirm Password *
            </label>
            <Input
              type={showPass ? "text" : "password"}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter password"
              required
              className="h-9 text-xs"
            />
          </div>

          {errorMsg && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          <Button type="submit" disabled={submitting} className="w-full h-9 text-xs">
            {submitting ? "Updating Password..." : "Update Password"}
          </Button>
        </form>
      )}
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-slate-50 p-4">
      <Suspense
        fallback={
          <div className="text-xs text-muted-foreground">Loading...</div>
        }
      >
        <ResetPasswordInner />
      </Suspense>
    </div>
  );
}
