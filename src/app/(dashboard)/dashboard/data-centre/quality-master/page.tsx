import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { QualityMasterClient } from "./quality-master-client";

export const metadata: Metadata = {
  title: "Quality Master | Data Centre",
  description:
    "Unified canonical Quality Master catalog linking Quality IDs, properties, dual RP recipes, loom allocations, and party destinations.",
};

export const dynamic = "force-dynamic";

export default async function QualityMasterPage() {
  await requirePermission(
    [
      Module.DATA_CENTRE,
      Module.PRODUCTION,
      Module.TAPE_PLANT,
      Module.LOOM,
      Module.LAMINATION,
      Module.PRINTING,
      Module.SETTINGS,
    ],
    "canRead"
  );

  return (
    <div className="flex-1 space-y-4 p-4 md:p-8 pt-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Data Centre
          </span>
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 mt-1">
            Quality Master & Chain Directory
          </h2>
          <p className="text-xs md:text-sm text-slate-500 mt-1">
            Single source of truth mapping Quality ID (Q001+) to canonical code, variant aliases, physical properties, dual RP recipes, assigned looms, and party destinations.
          </p>
        </div>
      </div>

      <QualityMasterClient />
    </div>
  );
}
