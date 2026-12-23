import { and, companies, eq, isNull, jobs, lt, or, sql, type CompanyRow } from "@job-radar/db";
import { classifyRules } from "@job-radar/core";
import PgBoss from "pg-boss";
import { crawlCompany } from "./crawl";
import type { Deps } from "./deps";
import { detectCompany } from "./detect";
import { env } from "./env";
import { info, warn } from "./log";
import { beat, initHealth } from "./health";
import { recomputeAll, recomputeProfile } from "./matching";
import { handleUserReport, maintenance, runAudit, verifyCompanyJobs, verifyOne } from "./verifyjobs";

export const Q = {
  schedule: "schedule:hourly",
  crawl: "crawl:company",
  verifyCompany: "verify:company",
  onClick: "verify:on-click",
  userReport: "verify:user-report",
  audit: "verify:audit",
  detect: "detect:company",
  maintenance: "maintenance:daily",
  testAdapter: "admin:test-adapter",
  matchProfile: "match:profile",
  matchAll: "match:all",
} as const;

const TZ = "Asia/Kolkata";

function istHour(d = new Date()) {
  return new Date(d.getTime() + 5.5 * 3600_000).getUTCHours();
}

async function company(deps: Deps, id: string): Promise<CompanyRow | undefined> {
  const [c] = await deps.db.select().from(companies).where(eq(companies.id, id));
  return c;
}

export async function startQueue(deps: Deps) {
  const boss = new PgBoss({ connectionString: env.QUEUE_DATABASE_URL ?? env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL!, schema: "pgboss", max: 4 });
  boss.on("error", (e) => warn("pg-boss error", { err: e.message }));
  await boss.start();
  for (const q of Object.values(Q)) await boss.createQueue(q).catch(() => {});
  await initHealth(boss);
  await beat(boss, "worker", true);
  setInterval(() => void beat(boss, "worker", true), 5 * 60_000).unref();

  // Hourly: enqueue companies whose crawl hour is now (spreads Workday tenants across the day).
  await boss.schedule(Q.schedule, "5 * * * *", {}, { tz: TZ });
  await boss.schedule(Q.audit, "30 2 * * *", {}, { tz: TZ });
  await boss.schedule(Q.maintenance, "15 4 * * *", {}, { tz: TZ });

  await boss.work(Q.schedule, async () => {
    const h = istHour();
    const due = await deps.db
      .select({ id: companies.id })
      .from(companies)
      .where(
        and(
          eq(companies.active, true),
          eq(companies.excluded, false),
          eq(companies.crawlHour, h),
          or(isNull(companies.lastCrawledAt), lt(companies.lastCrawledAt, sql`now() - interval '20 hours'`)),
        ),
      )
      .catch(async (e: Error) => {
        await beat(boss, "database", false, e.message);
        throw e;
      });
    await beat(boss, "database", true);
    for (const c of due) await boss.send(Q.crawl, { companyId: c.id }, { singletonKey: `crawl:${c.id}`, retryLimit: 1 });
    // Jobs stuck pending/unknown get another look.
    info("scheduled crawls", { hour: h, count: due.length });
  });
  // Record whether the app database answered this hour (the scheduler above queries it hourly).
  boss.on("error", (e) => {
    if (/quota|53000|ECONNREFUSED|terminat|timeout/i.test(e.message)) void beat(boss, "database", false, e.message);
  });

  // Crawls: 2 API-tier in parallel is fine (each domain is still serialised by the polite fetcher).
  for (let i = 0; i < 2; i++) {
    await boss.work<{ companyId: string }>(Q.crawl, async ([job]) => {
      const c = await company(deps, job!.data.companyId);
      if (!c) return;
      const r = await crawlCompany(deps, c);
      if (r.status === "ok") {
        await beat(boss, "crawl", true, c.name);
        await boss.send(Q.verifyCompany, { companyId: c.id }, { singletonKey: `verify:${c.id}` });
        // New jobs reach users within ~10 minutes (one batch for many crawls).
        if (r.report?.newJobs.length) await boss.send(Q.matchAll, {}, { singletonKey: "match:all", singletonSeconds: 600 } as never);
      }
    });
  }
  await boss.work<{ companyId: string }>(Q.verifyCompany, async ([job]) => {
    const c = await company(deps, job!.data.companyId);
    if (c) await verifyCompanyJobs(deps, c);
  });
  await boss.work<{ jobId: string }>(Q.onClick, { pollingIntervalSeconds: 1 }, async ([job]) => {
    const [row] = await deps.db.select().from(jobs).innerJoin(companies, eq(jobs.companyId, companies.id)).where(eq(jobs.id, job!.data.jobId));
    if (row) await verifyOne(deps, row.jobs, row.companies, "on-click");
  });
  await boss.work<{ jobId: string; reporterKey: string; reason?: string }>(Q.userReport, { pollingIntervalSeconds: 2 }, async ([job]) => {
    await handleUserReport(deps, job!.data.jobId, job!.data.reporterKey, job!.data.reason);
  });
  await boss.work<{ companyId: string }>(Q.detect, async ([job]) => {
    const c = await company(deps, job!.data.companyId);
    if (c) await detectCompany(deps, c);
  });
  // Admin "Test adapter": raw count + 5 normalized samples, nothing written. The return value is the job output.
  await boss.work<{ companyId: string }>(Q.testAdapter, { pollingIntervalSeconds: 1 }, async ([job]) => {
    const c = await company(deps, job!.data.companyId);
    if (!c) return { error: "company not found" };
    const r = await crawlCompany(deps, c, { dry: true, force: true, maxDetailFetches: 5 });
    return {
      status: r.status,
      via: r.via,
      reason: r.reason,
      rawCount: r.report?.found ?? 0,
      complete: r.report?.complete ?? false,
      samples: (r.sample ?? []).map((raw) => ({ title: raw.title, url: raw.url, ...classifyRules(raw, { name: c.name, kind: c.kind }) })),
    };
  });
  await boss.work<{ userId: string }>(Q.matchProfile, { pollingIntervalSeconds: 1 }, async ([job]) => recomputeProfile(deps, job!.data.userId));
  await boss.work(Q.matchAll, async () => recomputeAll(deps));
  await boss.work(Q.audit, async () => void (await runAudit(deps)));
  await boss.work(Q.maintenance, async () => void (await maintenance(deps)));

  info("worker started", { queues: Object.values(Q), worker: deps.workerName });
  return boss;
}
