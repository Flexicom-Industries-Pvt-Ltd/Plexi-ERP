import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { RollTracingSection } from "@/components/production/RollTracingSection";

export const metadata: Metadata = {
  title: "Roll Tracing & Production Genealogy | Flexicom ERP",
  description: "End-to-end manufacturing traveler across Loom, Lamination, Printing, and Bag Conversion.",
};

export const dynamic = "force-dynamic";

export default async function RollTracePage(props: {
  searchParams?: Promise<{ roll?: string }>;
}) {
  await requirePermission(
    [
      Module.ROLL_TRACE,
      Module.PRODUCTION,
      Module.LOOM,
      Module.LAMINATION,
      Module.PRINTING,
      Module.CONVERTEX,
      Module.VALVOMATIC,
    ],
    "canRead"
  );

  const searchParams = props.searchParams ? await props.searchParams : undefined;
  return (
    <div className="p-4 sm:p-6 space-y-6">
      <RollTracingSection initialRollNumber={searchParams?.roll} />
    </div>
  );
}
