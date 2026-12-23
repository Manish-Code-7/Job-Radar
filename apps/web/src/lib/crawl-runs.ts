import "server-only";
import { companies, crawlRuns, desc, eq, sql } from "@job-radar/db";
import { db } from "./db";

/** Admin view: the 25 most recent crawl runs with their company. */
export function recentCrawlRuns() {
  return db
    .select({
      id: crawlRuns.id,
      company: companies.name,
      status: sql<string>`${crawlRuns.status}`,
      via: crawlRuns.via,
      worker: sql<string>`${crawlRuns.worker}`,
      jobsFound: crawlRuns.jobsFound,
      jobsNew: crawlRuns.jobsNew,
      jobsClosed: crawlRuns.jobsClosed,
      startedAt: crawlRuns.startedAt,
    })
    .from(crawlRuns)
    .leftJoin(companies, eq(companies.id, crawlRuns.companyId))
    .orderBy(desc(crawlRuns.startedAt))
    .limit(25);
}

/** The same row after JSON: dates arrive as ISO text. */
export type LiveCrawlRun = Omit<Awaited<ReturnType<typeof recentCrawlRuns>>[number], "startedAt"> & { startedAt: string };
