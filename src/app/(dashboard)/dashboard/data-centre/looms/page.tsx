import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { LoomsClient } from "./looms-client";

export const metadata: Metadata = {
  title: "Circular Looms | Data Centre",
  description:
    "Add or deduct circular looms in the factory shed and review live machine allocation status.",
};

export const dynamic = "force-dynamic";

export default async function CircularLoomsPage() {
  await requirePermission([Module.DATA_CENTRE, Module.PRODUCTION, Module.LOOM], "canRead");

  return (
    <div className="flex-1 space-y-6 p-4 md:p-8 pt-6 max-w-7xl mx-auto">
      <div className="flex flex-col gap-1">
        <span className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Data Centre
        </span>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
          Circular Looms
        </h1>
        <p className="text-xs md:text-sm text-slate-500">
          Add or deduct active circular looms across the factory shed. Changes sync immediately to Loom Summary, 2-Hours Reading Sheet, Roll Cutting, Reports, and Bobbin Issue.
        </p>
      </div>

      <LoomsClient />
    </div>
  );
}
