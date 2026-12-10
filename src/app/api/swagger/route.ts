import { generateOpenApiSpec } from "@/lib/openapi";
import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/api-auth";
import { Module } from "@/generated/prisma";

export async function GET() {
  const authResult = await requireApiAuth({
    module: Module.SETTINGS,
    action: "canRead",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const spec = generateOpenApiSpec();
    return NextResponse.json(spec);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
