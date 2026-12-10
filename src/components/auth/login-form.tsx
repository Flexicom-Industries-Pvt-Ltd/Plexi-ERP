"use client";

import { useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authenticate } from "@/app/auth/actions";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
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
import { extractApiError, unwrapApiData } from "@/lib/api-client-utils";

interface ResetResponse {
  mode: "email" | "admin";
  supportEmail: string;
  supportPhone: string;
  message: string;
}

export function LoginForm() {
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";
  const urlError = searchParams.get("error");
  const resetSuccess = searchParams.get("reset") === "success";

  const [errorMessage, formAction, isPending] = useActionState(
    authenticate,
    undefined
  );
  const [showPassword, setShowPassword] = useState(false);

  // Forgot password dialog state
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotResult, setForgotResult] = useState<ResetResponse | null>(null);

  const queryErrorBanner =
    urlError === "account_inactive"
      ? "Your account has been deactivated. Contact IT Administration."
      : urlError === "AccessDenied"
        ? "Access denied. Check with your administrator."
        : null;

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError(null);
    setForgotSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Unable to submit reset request."));
      }
      const d = unwrapApiData<ResetResponse>(json);
      if (!d) throw new Error("Invalid server response.");
      setForgotResult(d);
    } catch (err) {
      setForgotError(
        err instanceof Error ? err.message : "Unable to submit reset request."
      );
    } finally {
      setForgotSubmitting(false);
    }
  };

  return (
    <div className="grid gap-5">
      {resetSuccess && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Password updated cleanly. Sign in with your new password.</span>
        </div>
      )}

      {queryErrorBanner && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 text-center">
          {queryErrorBanner}
        </div>
      )}

      <form action={formAction}>
        <input type="hidden" name="callbackUrl" value={callbackUrl} />

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <label
              className="text-sm font-medium leading-none text-foreground"
              htmlFor="email"
            >
              Corporate Email
            </label>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                <Mail className="h-4 w-4 text-muted-foreground" />
              </div>
              <input
                id="email"
                name="email"
                placeholder="name@flexicom.com"
                type="email"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect="off"
                required
                className="flex h-11 w-full rounded-md border border-input bg-white pl-10 pr-3 py-2 text-sm shadow-2xs transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <label
                className="text-sm font-medium leading-none text-foreground"
                htmlFor="password"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  setForgotError(null);
                  setForgotResult(null);
                  setForgotOpen(true);
                }}
                className="text-xs font-medium text-primary hover:underline underline-offset-4 cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                <Lock className="h-4 w-4 text-muted-foreground" />
              </div>
              <input
                id="password"
                name="password"
                placeholder="••••••••"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                className="flex h-11 w-full rounded-md border border-input bg-white pl-10 pr-10 py-2 text-sm shadow-2xs transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="mt-2 inline-flex h-11 w-full items-center justify-center rounded-md bg-primary px-8 py-2 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-70 cursor-pointer"
          >
            {isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </span>
            ) : (
              "Sign In to Flexicom ERP"
            )}
          </button>
        </div>
      </form>

      {errorMessage && (
        <div className="rounded-md bg-rose-50 p-3 text-xs font-medium text-rose-700 text-center border border-rose-200">
          {errorMessage}
        </div>
      )}

      {/* Hybrid Forgot Password Dialog */}
      <Dialog open={forgotOpen} onOpenChange={setForgotOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Reset Password</DialogTitle>
            <DialogDescription className="text-xs">
              Enter your corporate email to receive a reset link or notify IT Administration.
            </DialogDescription>
          </DialogHeader>

          {forgotResult ? (
            <div className="space-y-3 text-xs pt-1">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800 leading-relaxed">
                {forgotResult.message}
              </div>

              {(forgotResult.supportEmail || forgotResult.supportPhone) && (
                <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-1 text-[11px] text-muted-foreground">
                  <div className="font-semibold text-foreground">IT Support Desk</div>
                  {forgotResult.supportEmail && (
                    <div>Email: {forgotResult.supportEmail}</div>
                  )}
                  {forgotResult.supportPhone && (
                    <div>Phone: {forgotResult.supportPhone}</div>
                  )}
                </div>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setForgotOpen(false)}
                  className="w-full"
                >
                  Back to Sign In
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleForgotSubmit} className="space-y-3 text-xs pt-1">
              <div>
                <label className="block font-medium text-foreground mb-1">
                  Corporate Email *
                </label>
                <Input
                  type="email"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="name@flexicom.com"
                  required
                  className="h-9 text-xs"
                />
              </div>

              {forgotError && (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {forgotError}
                </div>
              )}

              <DialogFooter className="pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setForgotOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={forgotSubmitting}>
                  {forgotSubmitting ? "Sending..." : "Continue"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
