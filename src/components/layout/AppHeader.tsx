"use client";

import React, { useState } from "react";
import { HeadphonesIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { SidebarTrigger } from "@/components/ui/sidebar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { useBreadcrumbLabel } from "@/components/layout/breadcrumb-context";
import { ItSupportModal } from "@/components/support/ItSupportModal";
import { ActionBellPopover } from "@/components/layout/ActionBellPopover";
import { useKiosk } from "@/components/providers/KioskProvider";

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  gate: "Gate",
  inventory: "Inventory",
  production: "Production",
  approvals: "Shift Approvals",
  approved: "Approved Register",
  quality: "Quality Control",
  dispatch: "Dispatch",
  settings: "Settings",
  system: "System Health",
  "data-centre": "Data Centre",
  documents: "Document Control",
  hr: "HR & Time Office",
  employees: "Employee Master",
  combined: "Combined & Marking Sheet",
  overtime: "Overtime Register",
  advances: "Advance & Requisitions",
  payroll: "Monthly Payroll",
};

function formatSegment(segment: string, parent?: string) {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
  if (parent === "gate" && /^GE-\d/.test(segment)) return segment;
  if (parent === "gate") return "Entry";
  return segment.charAt(0).toUpperCase() + segment.slice(1).replace(/-/g, " ");
}

interface AppHeaderProps {
  userName?: string | null;
  userEmail?: string | null;
}

export function AppHeader({ userName, userEmail }: AppHeaderProps) {
  const pathname = usePathname();
  const breadcrumb = useBreadcrumbLabel();
  const { isKiosk } = useKiosk();
  const [supportOpen, setSupportOpen] = useState(false);

  const paths = pathname.split("/").filter(Boolean);

  if (isKiosk) {
    return null;
  }

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-white/75 px-4 backdrop-blur-xl shadow-2xs">
        <div className="flex items-center gap-2 min-w-0">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <div className="mr-2 h-4 w-px bg-border shrink-0" />

          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap truncate">
              {paths.map((path, index) => {
                const href = "/" + paths.slice(0, index + 1).join("/");
                const isLast = index === paths.length - 1;
                const parent = index > 0 ? paths[index - 1] : undefined;
                const title =
                  isLast && breadcrumb?.pageLabel
                    ? breadcrumb.pageLabel
                    : formatSegment(path, parent);

                return (
                  <React.Fragment key={href}>
                    <BreadcrumbItem className="truncate">
                      {isLast ? (
                        <BreadcrumbPage className="font-semibold text-primary truncate">
                          {title}
                        </BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink href={href} className="truncate">
                          {title}
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                    {!isLast && <BreadcrumbSeparator />}
                  </React.Fragment>
                );
              })}
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ActionBellPopover />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSupportOpen(true)}
            className="h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
            title="Contact IT Support"
          >
            <HeadphonesIcon className="h-3.5 w-3.5 text-primary" />
            <span className="hidden sm:inline">IT Support</span>
          </Button>
        </div>
      </header>

      <ItSupportModal
        open={supportOpen}
        onOpenChange={setSupportOpen}
        defaultName={userName}
        defaultEmail={userEmail}
        pageUrl={pathname}
      />
    </>
  );
}
