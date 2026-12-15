import { NextResponse } from "next/server";

/**
 * Checks whether a production sheet record is already approved and locked from edits.
 */
export function isSheetApproved(status: string | null | undefined): boolean {
  return String(status || "").toUpperCase() === "APPROVED";
}

/**
 * Standardized 409 Conflict JSON response when someone attempts to modify an approved production sheet.
 */
export function approvedSheetLockedResponse(
  sheetLabel: string,
  approvedBy?: string | null
) {
  const byText = approvedBy ? ` by ${approvedBy}` : "";
  return NextResponse.json(
    {
      success: false,
      code: "APPROVED_LOCKED",
      error: `${sheetLabel} is already APPROVED${byText} and locked from edits. Return it to Draft in Shift Approvals before editing.`,
    },
    { status: 409 }
  );
}
