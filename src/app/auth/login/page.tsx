import { Suspense } from "react";
import { LoginForm } from "@/components/auth/login-form";
import { LoginSupportBar } from "@/components/auth/LoginSupportBar";
import { Sparkles, ShieldCheck } from "lucide-react";
import Image from "next/image";

export default function LoginPage() {
  return (
    <div className="flex min-h-screen w-full bg-white">
      {/* Left Panel: Enterprise Branding */}
      <div className="hidden lg:flex w-1/2 flex-col justify-between bg-gradient-brand p-12 text-white relative overflow-hidden">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.1)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.1)_1px,transparent_1px)] bg-[size:24px_30px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)]" />

        <div className="relative z-10 flex items-center gap-4">
          <div className="flex shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-md">
            <Image
              src="/logo.png"
              alt="Flexicom Logo"
              width={48}
              height={48}
              className="h-12 w-12 object-contain"
            />
          </div>
          <span className="text-3xl font-bold tracking-tight">Flexicom ERP</span>
        </div>

        <div className="relative z-10 max-w-lg mb-12">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm font-medium backdrop-blur-md ring-1 ring-white/20">
            <Sparkles className="h-4 w-4 text-white" />
            <span>Central Manufacturing Platform</span>
          </div>
          <h1 className="text-4xl font-bold tracking-tight mb-6 leading-tight">
            Streamlining Production to Perfection
          </h1>
          <p className="text-white/80 text-lg leading-relaxed">
            Unified tracking across gate security, inventory control, woven production lines, biometric attendance, and verified document control.
          </p>
        </div>
      </div>

      {/* Right Panel: Clean Minimalist Login Form */}
      <div className="flex w-full lg:w-1/2 flex-col p-6 sm:p-12 lg:p-16 bg-white relative">
        <div className="flex justify-end pb-4">
          <LoginSupportBar />
        </div>

        <div className="flex-1 flex flex-col items-center justify-center">
          {/* Mobile Header */}
          <div className="flex lg:hidden flex-col items-center gap-3 mb-8 w-full max-w-[380px]">
            <div className="flex shrink-0 items-center justify-center rounded-2xl bg-white shadow-sm p-3.5 ring-1 ring-black/5">
              <Image
                src="/logo.png"
                alt="Flexicom Logo"
                width={56}
                height={56}
                className="h-14 w-14 object-contain"
              />
            </div>
            <span className="text-xl font-bold tracking-tight text-primary">
              Flexicom ERP
            </span>
          </div>

          <div className="w-full max-w-[380px] space-y-6">
            <div className="space-y-1.5 text-center lg:text-left">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                Welcome back
              </h2>
              <p className="text-sm text-muted-foreground">
                Sign in with your corporate credentials.
              </p>
            </div>

            <Suspense
              fallback={
                <div className="h-48 rounded-lg border border-border/50 animate-pulse bg-muted/20" />
              }
            >
              <LoginForm />
            </Suspense>

            <p className="text-center text-xs text-muted-foreground pt-2">
              Authorized Flexicom personnel only. All sessions and actions are audited.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span className="font-medium text-foreground">Encrypted Session</span>
          </div>
          <div>
            &copy; {new Date().getFullYear()} Flexicom Group. All rights reserved.
          </div>
        </div>
      </div>
    </div>
  );
}
