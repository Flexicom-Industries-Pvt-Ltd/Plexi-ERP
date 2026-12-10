"use client";

import { useState } from "react";
import { masterDataConfig, ModelConfig, ORGANIZATION_MODEL_NAMES } from "@/lib/config/master-data";
import { DynamicMasterTable } from "@/components/settings/DynamicMasterTable";
import { ShiftSettingsProvisionCard } from "@/components/settings/ShiftSettingsProvisionCard";
import { SmtpSettingsPanel } from "@/components/settings/SmtpSettingsPanel";
import { ItSupportSettingsPanel } from "@/components/settings/ItSupportSettingsPanel";
import {
  Building2,
  MapPin,
  Settings2,
  Clock,
  LayoutDashboard,
  Mail,
  HeadphonesIcon,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";

const iconMap: Record<string, LucideIcon> = {
  department: Building2,
  section: LayoutDashboard,
  location: MapPin,
  machine: Settings2,
  shift: Clock,
  configParameter: Settings2,
};

interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
}

export function OrganizationClient() {
  const models = Object.values(masterDataConfig).filter((m) =>
    ORGANIZATION_MODEL_NAMES.has(m.modelName)
  );
  const [activeKey, setActiveKey] = useState<string>(models[0]?.modelName || "email-smtp");
  const activeModel: ModelConfig | undefined = models.find(
    (m) => m.modelName === activeKey
  );

  const masterItems: NavItem[] = models.map((m) => ({
    key: m.modelName,
    label: m.title,
    icon: iconMap[m.modelName] || Settings2,
  }));

  const communicationItems: NavItem[] = [
    { key: "email-smtp", label: "Email & SMTP", icon: Mail },
    { key: "it-support", label: "IT Support Desk", icon: HeadphonesIcon },
  ];

  const allItems = [...masterItems, ...communicationItems];

  const renderDesktopButton = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = activeKey === item.key;

    return (
      <button
        key={item.key}
        type="button"
        onClick={() => setActiveKey(item.key)}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer ${
          isActive
            ? "bg-slate-100 text-slate-900 font-semibold"
            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon
            className={`h-4 w-4 shrink-0 ${
              isActive ? "text-slate-900" : "text-slate-400"
            }`}
          />
          <span className="truncate">{item.label}</span>
        </span>
        {isActive && (
          <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col md:flex-row gap-5 items-start">
      {/* Mobile Compact Horizontal Nav */}
      <div className="flex md:hidden w-full gap-1.5 overflow-x-auto pb-1">
        {allItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeKey === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveKey(item.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                isActive
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Desktop Minimalist Rail */}
      <aside className="hidden md:flex md:w-60 shrink-0 flex-col bg-white border border-slate-200 rounded-xl p-2">
        <div className="px-2.5 pt-1.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Factory Master Data
        </div>
        <div className="space-y-0.5">{masterItems.map(renderDesktopButton)}</div>

        <div className="my-2 border-t border-slate-100" />

        <div className="px-2.5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Communications
        </div>
        <div className="space-y-0.5">
          {communicationItems.map(renderDesktopButton)}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 w-full">
        {activeKey === "email-smtp" ? (
          <SmtpSettingsPanel />
        ) : activeKey === "it-support" ? (
          <ItSupportSettingsPanel />
        ) : activeModel ? (
          <div className="space-y-4">
            {activeModel.modelName === "shift" && <ShiftSettingsProvisionCard />}
            <DynamicMasterTable key={activeModel.modelName} modelConfig={activeModel} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
