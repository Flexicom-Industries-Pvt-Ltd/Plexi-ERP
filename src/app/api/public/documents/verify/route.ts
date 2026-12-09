import { NextRequest, NextResponse } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";
import {
  applyRateLimitHeaders,
  getClientIdentifier,
  rateLimit,
} from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function handleVerify(
  req: NextRequest,
  docRef: string,
  sig?: string | null,
  authCodeInput?: string | null
) {
  const rl = await rateLimit(getClientIdentifier(req, "doc-verify"), {
    maxRequests: 60,
    windowSeconds: 60,
  });

  if (!rl.success) {
    const res = NextResponse.json(
      { error: "Too many verification attempts. Please wait a minute." },
      { status: 429 }
    );
    return applyRateLimitHeaders(res, rl);
  }

  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : null;
  const userAgent = req.headers.get("user-agent") || null;

  const result = await DocumentControlService.verifyPublicDocument(docRef, sig, {
    ip,
    userAgent,
    authCodeInput,
  });

  const res = apiSuccess(result);
  return applyRateLimitHeaders(res, rl);
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const docRef = searchParams.get("ref")?.trim() || "";
  if (!docRef) {
    return apiError("Document reference (`ref`) is required", 400);
  }
  const sig = searchParams.get("s")?.trim() || searchParams.get("sig")?.trim() || null;
  const code = searchParams.get("code")?.trim() || null;
  return handleVerify(req, docRef, sig, code);
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const docRef = typeof body?.docRef === "string" ? body.docRef.trim() : "";
  if (!docRef) {
    return apiError("`docRef` is required", 400);
  }
  const sig = typeof body?.sig === "string" ? body.sig.trim() : null;
  const code = typeof body?.authCode === "string" ? body.authCode.trim() : null;
  return handleVerify(req, docRef, sig, code);
}
