import { auth } from "@/auth";
import { NextResponse } from "next/server";

// Use the auth wrapper from next-auth which attaches the session to the request
export default auth((req) => {
  const sessionUser = req.auth?.user;
  const isDeactivated = sessionUser?.role === "DEACTIVATED" || (sessionUser as any)?.isActive === false;
  const isLoggedIn = !!req.auth && !isDeactivated;
  const isAuthRoute = req.nextUrl.pathname.startsWith("/auth");
  const isWebhookDevicePost =
    req.nextUrl.pathname === "/api/hr/devices" &&
    req.method === "POST" &&
    (req.headers.has("x-webhook-secret") ||
      req.headers.has("x-api-key") ||
      req.headers.has("authorization"));

  const isPublicRoute =
    req.nextUrl.pathname === "/" ||
    req.nextUrl.pathname === "/verify" ||
    req.nextUrl.pathname.startsWith("/verify/") ||
    req.nextUrl.pathname.startsWith("/api/public/") ||
    req.nextUrl.pathname.startsWith("/api/auth") ||
    req.nextUrl.pathname.startsWith("/api/desktop/download") ||
    req.nextUrl.pathname.startsWith("/api/mobile/download") ||
    req.nextUrl.pathname === "/api/devices/policy" ||
    req.nextUrl.pathname === "/api/devices/verify-pin" ||
    req.nextUrl.pathname.startsWith("/api/health") ||
    req.nextUrl.pathname.startsWith("/api/cron") ||
    req.nextUrl.pathname.startsWith("/api/hr/webhook") ||
    req.nextUrl.pathname === "/api/hr/biometric-commands/pending" ||
    req.nextUrl.pathname === "/api/hr/biometric-commands/ack" ||
    req.nextUrl.pathname === "/api/hr/biometric-users/sync" ||
    isWebhookDevicePost;

  // If the user is trying to access an auth route (like login)
  if (isAuthRoute) {
    if (isLoggedIn) {
      // Redirect to dashboard if already logged in
      return Response.redirect(new URL("/dashboard", req.nextUrl));
    }
    return null;
  }

  // If the user is not logged in and it's not a public route
  if (!isLoggedIn && !isPublicRoute) {
    const loginUrl = new URL("/auth/login", req.nextUrl);
    if (!req.nextUrl.pathname.startsWith("/api/")) {
      const dest = `${req.nextUrl.pathname}${req.nextUrl.search}`;
      if (dest && dest !== "/" && dest !== "/dashboard") {
        loginUrl.searchParams.set("callbackUrl", dest);
      }
    }
    return Response.redirect(loginUrl);
  }

  // Inject Correlation ID and Request Metadata
  const correlationId = req.headers.get("x-correlation-id") || crypto.randomUUID();
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-correlation-id", correlationId);
  requestHeaders.set("x-request-method", req.method);
  requestHeaders.set("x-request-url", req.nextUrl.pathname);
  requestHeaders.set("x-request-start", Date.now().toString());

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("x-correlation-id", correlationId);

  return response;
});

// Exclude static Next.js assets, PWA service worker/manifest, public images, icons, fonts, and favicon
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|workbox-.*\\.js|manifest\\.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot)$).*)",
  ],
};
