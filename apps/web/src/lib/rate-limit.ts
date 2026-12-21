/**
 * Small in-memory sliding-window limiter (one web container, so memory is enough).
 * Keyed by client IP + bucket. Old entries are pruned as they are touched.
 */
const hits = new Map<string, number[]>();

export const LIMITS: { test: (path: string, method: string) => boolean; bucket: string; max: number; windowMs: number }[] = [
  { bucket: "signup", test: (p, m) => m === "POST" && p.startsWith("/api/auth/sign-up"), max: 5, windowMs: 60 * 60_000 },
  { bucket: "signin", test: (p, m) => m === "POST" && p.startsWith("/api/auth/sign-in"), max: 20, windowMs: 15 * 60_000 },
  { bucket: "otp", test: (p, m) => m === "POST" && /\/api\/auth\/(email-otp|forget-password|send-verification)/.test(p), max: 6, windowMs: 15 * 60_000 },
  { bucket: "resume", test: (p, m) => m === "POST" && p === "/api/me/resume", max: 10, windowMs: 60 * 60_000 },
  { bucket: "report", test: (p, m) => m === "POST" && /^\/api\/jobs\/[^/]+\/report$/.test(p), max: 30, windowMs: 60 * 60_000 },
];

/** Returns seconds to wait if over the limit, else null (and records the hit). */
export function checkLimit(ip: string, path: string, method: string, now = Date.now()): { bucket: string; retryAfter: number } | null {
  const rule = LIMITS.find((r) => r.test(path, method));
  if (!rule) return null;
  const key = `${rule.bucket}:${ip}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < rule.windowMs);
  if (recent.length >= rule.max) {
    hits.set(key, recent);
    return { bucket: rule.bucket, retryAfter: Math.ceil((rule.windowMs - (now - recent[0]!)) / 1000) };
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 50_000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60 * 60_000)) hits.delete(k);
  return null;
}
