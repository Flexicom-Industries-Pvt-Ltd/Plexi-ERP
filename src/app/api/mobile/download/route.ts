import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const releaseUrl =
      process.env.ANDROID_APK_RELEASE_URL ||
      "https://github.com/Flexicom-Industries-Pvt-Ltd/Plexi-ERP/releases/latest/download/Plexi-ERP.apk";

    const downloadsDir = path.join(process.cwd(), "public", "downloads");
    const candidates = [
      path.join(downloadsDir, "Plexi-ERP.apk"),
      path.join(downloadsDir, "plexi-erp.apk"),
    ];

    const localFile = candidates.find((p) => fs.existsSync(p));

    if (req.nextUrl.searchParams.get("format") === "json") {
      return NextResponse.json({
        available: true,
        version: "1.0.5",
        platform: "android",
        filename: "Plexi-ERP.apk",
        source: localFile ? "bundled" : "stream",
        url: "/api/mobile/download",
        publisher: "Flexicom Industries Pvt. Ltd.",
      });
    }

    if (localFile) {
      const buffer = fs.readFileSync(localFile);
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Disposition": 'attachment; filename="Plexi-ERP.apk"',
          "Content-Length": buffer.length.toString(),
          "Cache-Control": "no-store",
        },
      });
    }

    // Stream directly same-origin so mobile Chrome/Android DownloadManager never drops cross-origin 302 <a download> hops
    const upstream = await fetch(releaseUrl, {
      redirect: "follow",
      cache: "no-store",
    });

    if (upstream.ok && upstream.body) {
      const headers = new Headers({
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="Plexi-ERP.apk"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      const len = upstream.headers.get("content-length");
      if (len) headers.set("Content-Length", len);
      return new NextResponse(upstream.body, { status: 200, headers });
    }

    return NextResponse.redirect(releaseUrl, { status: 302 });
  } catch (error) {
    console.error("Mobile APK download handler error:", error);
    return NextResponse.json(
      { error: "Failed to resolve Android APK installer" },
      { status: 500 }
    );
  }
}
