import { NextResponse, type NextRequest } from "next/server";
import { neonAuth } from "@/lib/auth";
import { checkLimit } from "@/lib/rate-limit";

// Next 16 proxy (formerly middleware): signed-out visitors to /admin go to sign-in.
// The admin layout and every admin API still check the session and ADMIN_EMAILS themselves.
let mw: ((request: NextRequest) => ReturnType<ReturnType<ReturnType<typeof neonAuth>["middleware"]>>) | undefined;

const PROTECTED = /^\/(admin|feed|onboarding|settings)(\/|$)/;

export default function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path.startsWith("/api/")) {
    // Caddy sets X-Forwarded-For to the real client; the first entry is the visitor.
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const over = checkLimit(ip, path, req.method);
    if (over) {
      console.warn(JSON.stringify({ t: new Date().toISOString(), msg: "rate limited", bucket: over.bucket, path }));
      return NextResponse.json({ error: "Too many attempts. Please wait a bit and try again." }, { status: 429, headers: { "retry-after": String(over.retryAfter) } });
    }
    return NextResponse.next();
  }
  if (!PROTECTED.test(path)) return NextResponse.next();
  mw ??= neonAuth().middleware({ loginUrl: "/sign-in" });
  return mw(req);
}

export const config = {
  matcher: ["/admin/:path*", "/feed/:path*", "/onboarding/:path*", "/settings/:path*", "/api/auth/:path*", "/api/me/resume", "/api/jobs/:path*"],
};
