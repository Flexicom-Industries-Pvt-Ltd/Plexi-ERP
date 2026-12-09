"use client";

import React from "react";
import { usePathname } from "next/navigation";

export function DashboardMain({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isCockpit = pathname === "/dashboard";

  return (
    <main
      className={
        isCockpit
          ? "flex-1 min-w-0 max-w-full overflow-y-auto lg:overflow-hidden p-3 lg:p-4 bg-secondary/30"
          : "flex-1 min-w-0 max-w-full overflow-y-auto overflow-x-hidden p-3 pb-6 md:p-6 md:pb-6 bg-secondary/30"
      }
    >
      <div
        className={
          isCockpit
            ? "mx-auto max-w-[1600px] w-full min-w-0 lg:h-full"
            : "mx-auto max-w-7xl w-full min-w-0 h-full"
        }
      >
        {children}
      </div>
    </main>
  );
}
