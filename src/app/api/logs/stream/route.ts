import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { registerLogListener } from "@/lib/logging";

export const runtime = "nodejs"; // required for SSE
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authResult = await requireApiAuth({
    module: Module.SETTINGS,
    action: "canRead",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  const headers = new Headers({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const stream = new TransformStream();
  const writer = stream.writable.getWriter();

  const res = new Response(stream.readable, { status: 200, headers });

  const closeStream = () => {
    try {
      void writer.close();
    } catch {
      // ignore double close
    }
  };

  const fakeRes = {
    write: (chunk: string) => writer.write(new TextEncoder().encode(chunk)),
    on: () => {},
    end: closeStream,
  } as any;

  registerLogListener(fakeRes);

  // Send initial heartbeat
  void writer.write(new TextEncoder().encode("data: heartbeat\n\n")).catch(closeStream);

  const timeoutId = setTimeout(closeStream, 30 * 60 * 1000);
  request.signal?.addEventListener("abort", () => {
    clearTimeout(timeoutId);
    closeStream();
  });

  return res;
}
