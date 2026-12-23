import { boss } from "@/lib/boss";

export const dynamic = "force-dynamic";

/**
 * Public health check for uptime monitoring. Reads the heartbeats written by the worker and by the
 * backup service (wal = changes reaching R2, backup = nightly copy, restore = weekly restore test). 200 = healthy, 503 = something needs attention.
 */
export async function GET() {
  const limits: Record<string, number> = { worker: 15, database: 135, crawl: 26 * 60, wal: 30, backup: 30 * 60, restore: 9 * 24 * 60 }; // minutes
  try {
    const b = await boss();
    const { rows } = await b.getDb().executeSql(`select key, ok, detail, extract(epoch from now() - at) / 60 as mins from public.health`, []);
    const by = new Map(rows.map((r: { key: string; ok: boolean; detail: string | null; mins: number }) => [r.key, r]));
    const problems: string[] = [];
    for (const [key, max] of Object.entries(limits)) {
      const r = by.get(key);
      if (!r) problems.push(`${key}: no heartbeat yet`);
      else if (!r.ok) problems.push(`${key}: failing (${r.detail ?? "error"})`);
      else if (Number(r.mins) > max) problems.push(`${key}: last ok ${Math.round(Number(r.mins))} min ago`);
    }
    const body = { ok: problems.length === 0, problems, checks: Object.fromEntries([...by].map(([k, r]) => [k, { ok: r.ok, minutesAgo: Math.round(Number(r.mins)) }])) };
    return Response.json(body, { status: problems.length ? 503 : 200, headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ ok: false, problems: [`queue db: ${(e as Error).message.slice(0, 120)}`] }, { status: 503 });
  }
}
