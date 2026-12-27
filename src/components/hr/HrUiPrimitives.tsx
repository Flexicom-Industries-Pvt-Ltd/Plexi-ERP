"use client";

import React from "react";
import { LucideIcon, Search, X } from "lucide-react";

export type HrAccentTone =
  | "slate"
  | "sky"
  | "emerald"
  | "amber"
  | "rose"
  | "indigo"
  | "violet";

const TONE_ICON_STYLES: Record<HrAccentTone, string> = {
  slate: "bg-slate-100/90 text-slate-700 border-slate-200/70",
  sky: "bg-sky-50 text-sky-600 border-sky-200/70",
  emerald: "bg-emerald-50 text-emerald-600 border-emerald-200/70",
  amber: "bg-amber-50 text-amber-600 border-amber-200/70",
  rose: "bg-rose-50 text-rose-600 border-rose-200/70",
  indigo: "bg-indigo-50 text-indigo-600 border-indigo-200/70",
  violet: "bg-violet-50 text-violet-600 border-violet-200/70",
};

const TONE_VALUE_STYLES: Record<HrAccentTone, string> = {
  slate: "text-slate-900",
  sky: "text-sky-700",
  emerald: "text-emerald-700",
  amber: "text-amber-700",
  rose: "text-rose-700",
  indigo: "text-indigo-700",
  violet: "text-violet-700",
};

const AVATAR_PALETTES = [
  "bg-sky-50 text-sky-700 border-sky-200/70",
  "bg-indigo-50 text-indigo-700 border-indigo-200/70",
  "bg-emerald-50 text-emerald-700 border-emerald-200/70",
  "bg-amber-50 text-amber-700 border-amber-200/70",
  "bg-violet-50 text-violet-700 border-violet-200/70",
  "bg-cyan-50 text-cyan-700 border-cyan-200/70",
];

function getInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

export function HrPageShell({
  expanded = false,
  children,
}: {
  expanded?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={
        expanded
          ? "fixed top-[var(--titlebar-height,0px)] inset-x-0 bottom-0 z-50 bg-[#f8fafc] flex flex-col p-3.5 sm:p-5 gap-3.5 overflow-hidden"
          : "space-y-4"
      }
    >
      {children}
    </div>
  );
}

export function HrPageHeader({
  icon: Icon,
  eyebrow = "HR & Time Office",
  title,
  badge,
  meta,
  actions,
}: {
  icon: LucideIcon;
  eyebrow?: string;
  title: string;
  badge?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)] px-4 sm:px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="h-10 w-10 rounded-xl bg-sky-50/90 border border-sky-200/70 text-sky-600 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
              {eyebrow}
            </span>
            {meta}
          </div>
          <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 truncate">
              {title}
            </h1>
            {badge}
          </div>
        </div>
      </div>

      {actions && (
        <div className="flex items-center gap-2 flex-wrap shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function HrCountBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100/90 border border-slate-200/70 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-600 tabular-nums">
      {children}
    </span>
  );
}

export function HrStatCard({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  tone = "slate",
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: React.ReactNode;
  icon: LucideIcon;
  tone?: HrAccentTone;
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`text-left w-full rounded-2xl bg-white border border-slate-200/80 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-200 ${
        onClick
          ? "cursor-pointer hover:border-sky-300 hover:shadow-[0_6px_18px_-6px_rgba(14,165,233,0.18)]"
          : "hover:border-slate-300/80"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400 truncate">
          {label}
        </span>
        <span
          className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${TONE_ICON_STYLES[tone]}`}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span
          className={`text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight ${TONE_VALUE_STYLES[tone]}`}
        >
          {value}
        </span>
        {unit && (
          <span className="text-[11px] font-medium text-slate-400">{unit}</span>
        )}
      </div>
      {hint && (
        <div className="mt-1.5 text-[11px] text-slate-500 truncate">{hint}</div>
      )}
    </Tag>
  );
}

export function HrSegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  size = "sm",
}: {
  items: ReadonlyArray<{ key: T; label: string }>;
  value: T;
  onChange: (key: T) => void;
  size?: "xs" | "sm";
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-xl bg-slate-100/90 border border-slate-200/70 p-1 overflow-x-auto max-w-full no-scrollbar">
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onChange(item.key)}
            className={`whitespace-nowrap rounded-lg transition-all cursor-pointer ${
              size === "xs"
                ? "px-2.5 py-1 text-[11px]"
                : "px-3 py-1.5 text-xs"
            } ${
              active
                ? "bg-white text-slate-900 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/80"
                : "text-slate-600 font-medium hover:text-slate-900 hover:bg-white/50"
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function HrSearchInput({
  value,
  onChange,
  placeholder = "Search ID or name...",
  className = "w-full sm:w-56",
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200/80 bg-slate-50/80 text-xs text-slate-800 placeholder:text-slate-400 transition-all focus:outline-none focus:bg-white focus:border-sky-400 focus:ring-4 focus:ring-sky-500/10"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function HrEmployeeIdentity({
  code,
  name,
  subtitle,
  compact = false,
}: {
  code: string;
  name: string;
  subtitle?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        className={`${
          compact ? "h-7 w-7 text-[10px]" : "h-8 w-8 text-[11px]"
        } rounded-xl border font-bold tracking-tight flex items-center justify-center shrink-0 ${getAvatarTone(
          code || name
        )}`}
      >
        {getInitials(name)}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`${
              compact ? "text-[11.5px]" : "text-xs"
            } font-semibold text-slate-900 truncate`}
          >
            {name}
          </span>
          <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200/70 px-1.5 py-0 text-[10px] font-mono font-semibold text-slate-600 shrink-0">
            {code}
          </span>
        </div>
        {subtitle && (
          <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
}

export function HrStatusPill({
  label,
  tone = "slate",
  dot = true,
}: {
  label: string;
  tone?: HrAccentTone;
  dot?: boolean;
}) {
  const pillMap: Record<HrAccentTone, string> = {
    slate: "bg-slate-100/90 text-slate-700 border-slate-200/80",
    sky: "bg-sky-50 text-sky-700 border-sky-200/80",
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    amber: "bg-amber-50 text-amber-800 border-amber-200/80",
    rose: "bg-rose-50 text-rose-700 border-rose-200/80",
    indigo: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    violet: "bg-violet-50 text-violet-700 border-violet-200/80",
  };
  const dotMap: Record<HrAccentTone, string> = {
    slate: "bg-slate-400",
    sky: "bg-sky-500",
    emerald: "bg-emerald-500",
    amber: "bg-amber-500",
    rose: "bg-rose-500",
    indigo: "bg-indigo-500",
    violet: "bg-violet-500",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold tracking-tight whitespace-nowrap ${pillMap[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotMap[tone]}`} />}
      {label}
    </span>
  );
}

export const hrSelectClassName =
  "h-9 px-3 rounded-xl border border-slate-200/80 bg-white text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-slate-300 focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/10 cursor-pointer";

export const hrInputClassName =
  "h-9 px-3 rounded-xl border border-slate-200/80 bg-white text-xs text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/10";
