import { NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";
import { masterDataConfig } from "@/lib/config/master-data";

export async function GET(request: Request, context: { params: Promise<{ model: string }> }) {
  const { model } = await context.params;
  const modelConfig = masterDataConfig[model];
  if (!modelConfig) return NextResponse.json({ error: "Invalid model" }, { status: 400 });

  const requiredModule = (modelConfig.requiredModule || Module.SETTINGS) as Module;
  const readModules = (modelConfig.readModules || [requiredModule]) as Module[];

  const authResult = await requireApiAuth({ module: readModules, action: "canRead" });
  if (!authResult.ok) return authResult.response;


  try {
    const includeMap: Record<string, Record<string, boolean>> = {
      stock: { uom: true },
      subCategory: { category: true },
      section: { department: true },
      machine: { section: true },
    };
    const include = includeMap[modelConfig.modelName];
    const records = await (db as any)[modelConfig.modelName].findMany({
      orderBy: { createdAt: 'desc' },
      ...(include ? { include } : {}),
    });
    if (modelConfig.modelName === "configParameter" && Array.isArray(records)) {
      const safe = records.map((r: any) =>
        r.key === "SMTP_PASS" && r.value
          ? { ...r, value: "[ENCRYPTED — manage via Email & SMTP tab]" }
          : r
      );
      return NextResponse.json(safe);
    }
    return NextResponse.json(records);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ model: string }> }) {
  const { model } = await context.params;
  const modelConfig = masterDataConfig[model];
  if (!modelConfig) return NextResponse.json({ error: "Invalid model" }, { status: 400 });

  const requiredModule = (modelConfig.requiredModule || Module.SETTINGS) as Module;

  const authResult = await requireApiAuth({ module: requiredModule, action: "canCreate" });
  if (!authResult.ok) return authResult.response;
  const { user } = authResult;



  try {
    const body = await request.json();
    const allowed = new Set(modelConfig.fields.map((f) => f.key));
    const data = Object.fromEntries(Object.entries(body).filter(([key]) => allowed.has(key)));

    const newRecord = await (db as any)[modelConfig.modelName].create({
      data,
    });

    logEvent({
      userId: user.id,
      module: requiredModule,
      severity: "INFO",
      action: `Created ${modelConfig.title} Record`,
      payload: body,
      meta: { model: modelConfig.modelName, recordId: newRecord.id },
    }).catch(console.error);

    return NextResponse.json(newRecord);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
