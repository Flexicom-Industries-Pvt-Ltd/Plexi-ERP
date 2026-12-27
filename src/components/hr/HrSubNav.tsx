"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Clock,
  Users,
  CalendarDays,
  Timer,
  Wallet,
  Banknote,
} from "lucide-react";

const HR_SUBMODULES = [
  { label: "Live Attendance", href: "/dashboard/hr", icon: Clock },
  { label: "Employees", href: "/dashboard/hr/employees", icon: Users },
  { label: "Combined & Marking", href: "/dashboard/hr/combined", icon: CalendarDays },
  { label: "Overtime", href: "/dashboard/hr/overtime", icon: Timer },
  { label: "Advances & Slips", href: "/dashboard/hr/advances", icon: Wallet },
  { label: "Monthly Payroll", href: "/dashboard/hr/payroll", icon: Banknote },
];

export function HrSubNav() {
  const pathname = usePathname();

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-border/60">
      {HR_SUBMODULES.map((item) => {
        const isActive =
          item.href === "/dashboard/hr"
            ? pathname === "/dashboard/hr"
            : pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              isActive
                ? "bg-slate-900 text-white shadow-2xs"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
