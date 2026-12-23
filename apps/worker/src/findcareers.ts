import { detectFromSignals, Priority, type Ats } from "@job-radar/core";
import { companies, eq, type CompanyRow } from "@job-radar/db";
import type { Deps } from "./deps";
import { info } from "./log";

const NOT_OFFICIAL = /(linkedin|naukri|indeed|glassdoor|ambitionbox|foundit|monster|instahyre|cutshort|wellfound|angel|internshala|unstop|apna|shine|timesjobs|simplyhired|ziprecruiter|builtin|crunchbase|facebook|instagram|twitter|x|youtube|reddit|quora|wikipedia|medium|github|hirist|iimjobs|freshersworld|peerlist|ycombinator|workatastartup|tracxn|jooble|talent|geeksforgeeks)\.[a-z.]+$/i;
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Kept out of the search itself, so the ten results are not all job boards. */
const JOB_BOARDS = ["linkedin.com", "naukri.com", "indeed.com", "glassdoor.com", "glassdoor.co.in", "ambitionbox.com", "instahyre.com", "cutshort.io", "foundit.in", "simplyhired.co.in", "wellfound.com", "internshala.com", "unstop.com", "hirist.tech", "scribd.com"];

/** Endings companies add to their own name in a domain or board slug: "navihq", "leadsquaredhrms". */
const OWN_SUFFIX = /^(hq|hrms|india|in|tech|technologies|labs?|ai|io|app|inc|ltd|group|global|software|careers?|jobs?|\d)*$/;
/** The whole name, not just its start: "clari" must not match "clarivate". */
const belongsTo = (key: string, s: string) => s.startsWith(key) && OWN_SUFFIX.test(s.slice(key.length));

/** Pick the company's own careers page (or hosted job board) from search results; null when nothing clearly belongs to it. */
export function pickCareersUrl(name: string, results: { url: string }[]): { url: string; ats?: Ats } | null {
  const key = squash(name.replace(/\(.*?\)|\/.*$/g, "").replace(/\b(india|technologies|technology|tech|software|labs?|ai)\b/gi, "")) || squash(name);
  if (key.length < 3) return null;
  let own: string | null = null;
  for (const { url } of results) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    const hit = detectFromSignals({ pageUrl: url, urls: [], html: "" })[0];
    if (hit?.slug && belongsTo(key, squash(hit.slug))) return { url: hit.careersUrl ?? url, ats: hit.ats };
    const host = u.hostname.replace(/^www\./, "");
    if (NOT_OFFICIAL.test(host)) continue;
    // The registrable name must be the company name: "plivo.com", "careers.navi.com".
    const site = squash(host.split(".").slice(-2)[0] ?? "");
    // Three-letter names are shared by many organisations (mpl.org is a library).
    if (key.length < 4 && !/\.(com|in|ai|io|co)$/.test(host)) continue;
    if (!own && belongsTo(key, site) && /(career|job|join|hiring|work-with|opening)/i.test(url)) own = url;
  }
  return own ? { url: own } : null;
}

export async function findCareers(deps: Deps, c: CompanyRow, o: { dry?: boolean } = {}): Promise<string | null> {
  if (!deps.firecrawl?.search) return null;
  const r = await deps.router.spend({
    provider: "firecrawl",
    estimate: 2,
    priority: Priority.UserTriggered, // only ever run by hand, so it may use more than one day's share (never past the month)
    task: "find-careers",
    companyId: c.id,
    async call() {
      const v = await deps.firecrawl!.search!(`${c.name.replace(/\(.*?\)|\/.*$/g, "").trim()} company official careers page`, 10, JOB_BOARDS);
      return { value: v.results, units: v.creditsUsed };
    },
  });
  if (r.status !== "ok") {
    info("find careers skipped", { company: c.name, reason: r.status === "denied" ? r.reason : r.error });
    return null;
  }
  const pick = pickCareersUrl(c.name, r.value);
  info("find careers", { company: c.name, picked: pick?.url ?? null, saw: r.value.map((x) => x.url) });
  if (pick && !o.dry) await deps.db.update(companies).set({ careersUrl: pick.url, updatedAt: new Date() }).where(eq(companies.id, c.id));
  return pick?.url ?? null;
}
