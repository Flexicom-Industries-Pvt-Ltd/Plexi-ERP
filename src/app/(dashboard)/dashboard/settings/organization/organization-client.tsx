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
} from "lucide-react";

const iconMap: Record<string, any> = {
  department: Building2,
  section: LayoutDashboard,
  location: MapPin,
  machine: Settings2,
  shift: Clock,
  configParameter: Settings2,
};

export function OrganizationClient() {
  const models = Object.values(masterDataConfig).filter((m) =>
    ORGANIZATION_MODEL_NAMES.has(m.modelName)
  );
  const [activeKey, setActiveKey] = useState<string>(models[0]?.modelName || "email-smtp");
  const activeModel: ModelConfig | undefined = models.find(
    (m) => m.modelName === activeKey
  );

  return (
    <div className="flex flex-col md:flex-row gap-6 h-full">
      {/* Sidebar Navigation for Settings */}
      <div className="w-full md:w-64 shrink-0 flex flex-col gap-1">
        <h3 className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
          Master Data
        </h3>
        {models.map((model) => {
          const Icon = iconMap[model.modelName] || Settings2;
          const isActive = activeKey === model.modelName;

          return (
            <button
              key={model.modelName}
              type="button"
              onClick={() => setActiveKey(model.modelName)}
              className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                isActive
                  ? "bg-primary text-white shadow-md shadow-primary/20"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? "text-white" : "text-slate-400"}`} />
              <span>{model.title}</span>
            </button>
          );
        })}

        <h3 className="px-4 pt-4 pb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          Communications &amp; Support
        </h3>
        <button
          type="button"
          onClick={() => setActiveKey("email-smtp")}
          className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all cursor-pointer ${
            activeKey === "email-smtp"
              ? "bg-primary text-white shadow-md shadow-primary/20"
              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          <Mail
            className={`h-5 w-5 ${
              activeKey === "email-smtp" ? "text-white" : "text-slate-400"
            }`}
          />
          <span>Email &amp; SMTP</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveKey("it-support")}
          className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all cursor-pointer ${
            activeKey === "it-support"
              ? "bg-primary text-white shadow-md shadow-primary/20"
              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          <HeadphonesIcon
            className={`h-5 w-5 ${
              activeKey === "it-support" ? "text-white" : "text-slate-400"
            }`}
          />
          <span>IT Support Desk</span>
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0">
        {activeKey === "email-smtp" ? (
          <SmtpSettingsPanel />
        ) : activeKey === "it-support" ? (
          <ItSupportSettingsPanel />
        ) : activeModel ? (
          <>
            {activeModel.modelName === "shift" && <ShiftSettingsProvisionCard />}
            <DynamicMasterTable key={activeModel.modelName} modelConfig={activeModel} />
          </>
        ) : null}
      </div>
    </div>
  );
}
