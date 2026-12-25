import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { PartiesClient } from "./parties-client";

export const metadata: Metadata = {
  title: "Party Master | Data Centre",
  description:
    "Normalized Party-Destination Directory where 1 Party = Party Name + Destination with multi-quality assignments.",
};

export const dynamic = "force-dynamic";

export default async function PartyMasterPage() {
  await requirePermission(
    [
      Module.DATA_CENTRE,
      Module.PRINTING,
      Module.PRODUCTION,
      Module.CONVERTEX,
      Module.VALVOMATIC,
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
            Party & Destination Master
          </h2>
          <p className="text-xs md:text-sm text-slate-500 mt-1">
            Rule: 1 Party = Party Name + Destination (e.g. Ultratech - Roorkee, Ultratech - Jalandhar). Assign one or multiple Quality IDs to each Party-Destination.
          </p>
        </div>
      </div>

      <PartiesClient />
    </div>
  );
}
