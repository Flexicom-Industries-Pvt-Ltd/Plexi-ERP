import { Module } from "@/generated/prisma";

export type RbacAction = "canCreate" | "canRead" | "canUpdate" | "canDelete" | "canWrite";

export interface RbacModuleDefinition {
  module: Module;
  label: string;
  category: "Governance & Admin" | "Operations & Workforce" | "Production Lines";
  description: string;
}

/**
 * Single source of truth for all active, implemented ERP modules governed by RBAC.
 * Phantom/unbuilt modules (FINISHED_GOODS, QUALITY_CONTROL, MAINTENANCE, DISPATCH)
 * are intentionally excluded so they can never be assigned or appear in Role UI.
 */
export const ACTIVE_RBAC_MODULES: readonly RbacModuleDefinition[] = [
  {
    module: Module.SETTINGS,
    label: "System Settings & Logs",
    category: "Governance & Admin",
    description: "Organization configuration, Roles matrix, Audit Logs, SMTP & API Docs",
  },
  {
    module: Module.USERS,
    label: "User Directory",
    category: "Governance & Admin",
    description: "Create, edit, activate/deactivate user accounts",
  },
  {
    module: Module.DOCUMENT_CONTROL,
    label: "Document Control",
    category: "Governance & Admin",
    description: "Issued document register, verification & retraction",
  },
  {
    module: Module.DATA_CENTRE,
    label: "Data Centre",
    category: "Governance & Admin",
    description: "Operators, supervisors, contractors, stock catalog & recipes",
  },
  {
    module: Module.SECURITY_GATE,
    label: "Security & Gate",
    category: "Operations & Workforce",
    description: "Truck entry/exit gate register, weighing & consignments",
  },
  {
    module: Module.INVENTORY,
    label: "Inventory & Ledger",
    category: "Operations & Workforce",
    description: "Stock catalog, pending gate receipts & manual adjustments",
  },
  {
    module: Module.HR,
    label: "HR & Attendance",
    category: "Operations & Workforce",
    description: "Biometric terminals, attendance register, punches & exports",
  },
  {
    module: Module.TAPE_PLANT,
    label: "Tape Plant",
    category: "Production Lines",
    description: "Planning, temperature, drive parameters & bobbin stock",
  },
  {
    module: Module.LOOM,
    label: "Loom Section",
    category: "Production Lines",
    description: "Loom summary, changeover, 2-hr reading & roll cutting",
  },
  {
    module: Module.LAMINATION,
    label: "Lamination",
    category: "Production Lines",
    description: "Lamination reports, raw materials, wastage & summary",
  },
  {
    module: Module.PRINTING,
    label: "Printing",
    category: "Production Lines",
    description: "Printing reports, raw materials, wastage & summary",
  },
  {
    module: Module.CONVERTEX,
    label: "Convertex",
    category: "Production Lines",
    description: "Convertex bag conversion reports, wastage & summary",
  },
  {
    module: Module.VALVOMATIC,
    label: "Valvomatic",
    category: "Production Lines",
    description: "Valvomatic line production reports, wastage & summary",
  },
  {
    module: Module.RECYCLING_PLANT,
    label: "Recycling Plant (RP)",
    category: "Production Lines",
    description: "Wastage collection & RP granule production",
  },
  {
    module: Module.ROLL_TRACE,
    label: "Roll Tracing",
    category: "Production Lines",
    description: "End-to-end roll genealogy across loom, lamination, printing & conversion",
  },
  {
    module: Module.PRODUCTION,
    label: "Production (Global)",
    category: "Production Lines",
    description: "Cross-line production dashboards, characteristics & shift overview",
  },
] as const;

export const ACTIVE_MODULE_VALUES = ACTIVE_RBAC_MODULES.map((m) => m.module) as [
  Module,
  ...Module[],
];

export const ACTIVE_MODULE_SET = new Set<string>(ACTIVE_MODULE_VALUES);

export const REMOVED_LEGACY_MODULES = new Set<string>([
  "FINISHED_GOODS",
  "QUALITY_CONTROL",
  "MAINTENANCE",
  "DISPATCH",
]);

export function isActiveRbacModule(moduleName: string | Module): boolean {
  return ACTIVE_MODULE_SET.has(String(moduleName));
}

export interface PermissionRecord {
  module: string;
  canRead?: boolean;
  canCreate?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
}

export function matchesPermissionAction(
  perm: PermissionRecord,
  action: RbacAction
): boolean {
  if (action === "canWrite") {
    return Boolean(perm.canCreate || perm.canUpdate);
  }
  return Boolean(perm[action]);
}

export function hasModulePermission(
  permissions: readonly PermissionRecord[] | null | undefined,
  moduleOrModules: string | Module | ReadonlyArray<string | Module>,
  action: RbacAction = "canRead"
): boolean {
  if (!permissions || permissions.length === 0) return false;
  const targets = Array.isArray(moduleOrModules)
    ? moduleOrModules.map(String)
    : [String(moduleOrModules)];

  return permissions.some((p) => {
    const mod = String(p.module);
    if (mod !== "ALL" && !isActiveRbacModule(mod)) return false;
    if (mod !== "ALL" && !targets.includes(mod)) return false;
    return matchesPermissionAction(p, action);
  });
}
