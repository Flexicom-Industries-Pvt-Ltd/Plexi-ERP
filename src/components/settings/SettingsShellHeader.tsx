"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Building2, Cpu, Server, Shield, Users } from "lucide-react";

const SETTINGS_TABS = [
  {
    href: "/dashboard/settings/organization",
    label: "General & Master Data",
    icon: Building2,
    requiresSettings: true,
  },
  {
    href: "/dashboard/settings/devices",
    label: "Device Control",
    icon: Cpu,
    requiresSettings: true,
  },
  {
    href: "/dashboard/settings/users",
    label: "Users",
    icon: Users,
    requiresSettings: false,
  },
  {
    href: "/dashboard/settings/roles",
    label: "Roles & Permissions",
    icon: Shield,
    requiresSettings: true,
  },
  {
    href: "/dashboard/settings/logs",
    label: "Audit Logs",
    icon: Activity,
    requiresSettings: true,
  },
  {
    href: "/dashboard/settings/system",
    label: "System Health",
    icon: Server,
    requiresSettings: true,
  },
] as const;

const PAGE_DESCRIPTIONS: Record<string, string> = {
  "/dashboard/settings/organization":
    "Configure factory master data, shifts, outgoing SMTP relay, and IT Support routing.",
  "/dashboard/settings/devices":
    "Monitor PCs, floor tablets, and phones, approve mobile access, and toggle full-device Kiosk lock.",
  "/dashboard/settings/users":
    "Provision employee accounts, assign RBAC roles, and manage activation status.",
  "/dashboard/settings/roles":
    "Define module-level CRUD access, evidence capture policies, and override permissions.",
  "/dashboard/settings/logs":
    "Real-time enterprise audit trail, request traces, diffs, and system telemetry.",
  "/dashboard/settings/system":
    "Monitor database readiness, cron retention jobs, biometric sync health, and export queues.",
};

interface SettingsShellHeaderProps {
  hasSettingsAccess?: boolean;
  hasUsersAccess?: boolean;
}

export function SettingsShellHeader({
  hasSettingsAccess = true,
  hasUsersAccess = true,
}: SettingsShellHeaderProps) {
  const pathname = usePathname() || "/dashboard/settings/organization";

  const visibleTabs = SETTINGS_TABS.filter((tab) =>
    tab.requiresSettings ? hasSettingsAccess : hasUsersAccess
  );

  const matchedDescription =
    Object.entries(PAGE_DESCRIPTIONS).find(([prefix]) =>
      pathname.startsWith(prefix)
    )?.[1] ||
    "System configuration, user access governance, and audit controls.";

  return (
    <header className="border-b border-slate-200 pb-4 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Settings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 truncate">
            {matchedDescription}
          </p>
        </div>

        <nav
          aria-label="Settings sections"
          className="inline-flex items-center gap-1 p-1 rounded-lg border border-slate-200 bg-slate-50/80 overflow-x-auto max-w-full shrink-0"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-white text-slate-900 border border-slate-200/80 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${
                    active ? "text-slate-900" : "text-slate-400"
                  }`}
                />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
