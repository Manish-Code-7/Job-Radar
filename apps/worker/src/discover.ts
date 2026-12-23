import { findIndiaFacet, isFetchError, parseLocations, parseWorkdayUrl, type Ats, type PoliteFetcher } from "@job-radar/core";

/**
 * Finds a company's public job board by trying its likely name on the open ATS feeds (free, no browser).
 * A board only counts if it lists jobs in India, which also weeds out unrelated companies with the same name.
 */
export interface Candidate {
  name: string;
  kind?: string;
  /** Board names to try; defaults to the company name without spaces. */
  slugs?: string[];
  /** Known Workday sites to try. */
  workday?: string[];
}

export interface FoundBoard {
  name: string;
  kind: string;
  ats: Ats;
  slug?: string;
  careers: string;
  indiaJobs: number;
  boardName?: string;
}

type Probe = (slug: string, http: PoliteFetcher) => Promise<{ india: number; careers: string; boardName?: string }>;

const inIndia = (locs: (string | undefined)[], title: string) => parseLocations(locs.filter((l): l is string => !!l), undefined, title).cities.length > 0 || /\bindia\b/i.test(locs.join(" "));
const enc = encodeURIComponent;

export const PROBES: [Ats, Probe][] = [
  ["greenhouse", async (s, http) => {
    const d = await http.json<{ jobs: { title: string; location?: { name?: string } }[] }>(`https://boards-api.greenhouse.io/v1/boards/${enc(s)}/jobs`);
    return { india: d.jobs.filter((j) => inIndia([j.location?.name], j.title)).length, careers: `https://job-boards.greenhouse.io/${s}` };
  }],
  ["lever", async (s, http) => {
    const d = await http.json<{ text: string; country?: string; categories?: { location?: string; allLocations?: string[] } }[]>(`https://api.lever.co/v0/postings/${enc(s)}?mode=json`);
    return { india: d.filter((j) => j.country === "IN" || inIndia([j.categories?.location, ...(j.categories?.allLocations ?? [])], j.text)).length, careers: `https://jobs.lever.co/${s}` };
  }],
  ["ashby", async (s, http) => {
    const d = await http.json<{ jobs: { title: string; location?: string; secondaryLocations?: { location: string }[] }[] }>(`https://api.ashbyhq.com/posting-api/job-board/${enc(s)}`);
    return { india: d.jobs.filter((j) => inIndia([j.location, ...(j.secondaryLocations ?? []).map((x) => x.location)], j.title)).length, careers: `https://jobs.ashbyhq.com/${s}` };
  }],
];

async function probeWorkday(url: string, http: PoliteFetcher): Promise<number> {
  const s = parseWorkdayUrl(url);
  if (!s) return 0;
  const page = async (appliedFacets: Record<string, string[]>) => {
    const r = await http.fetch({ url: `${s.cxsBase}/jobs`, method: "POST", useCache: false, headers: { accept: "application/json", "content-type": "application/json", origin: s.origin, referer: `${s.origin}/${s.site}` }, body: JSON.stringify({ appliedFacets, limit: 20, offset: 0, searchText: "" }) });
    return r.status === 200 ? (JSON.parse(r.body) as { total?: number; facets?: Parameters<typeof findIndiaFacet>[0] }) : null;
  };
  const india = findIndiaFacet((await page({}))?.facets);
  return india ? ((await page({ [india.param]: [india.id] }))?.total ?? 0) : 0;
}

export async function discoverBoard(c: Candidate, http: PoliteFetcher): Promise<FoundBoard | null> {
  const kind = c.kind ?? "Product";
  for (const url of c.workday ?? []) {
    const n = await probeWorkday(url, http).catch(() => 0);
    if (n > 0) return { name: c.name, kind, ats: "workday", careers: url, indiaJobs: n };
  }
  const slugs = c.slugs ?? [c.name.toLowerCase().replace(/[^a-z0-9]/g, "")];
  const hits = await Promise.all(
    PROBES.map(async ([ats, probe]) => {
      for (const slug of slugs) {
        try {
          const r = await probe(slug, http);
          if (r.india > 0) return { name: c.name, kind, ats, slug, careers: r.careers, indiaJobs: r.india, boardName: r.boardName } satisfies FoundBoard;
        } catch (e) {
          if (isFetchError(e) && (e.kind === "robots_disallowed" || e.kind === "circuit_open" || e.kind === "blocked")) return null; // told no: stop asking
        }
      }
      return null;
    }),
  );
  return hits.filter((h) => h !== null).sort((a, b) => b.indiaJobs - a.indiaJobs)[0] ?? null;
}
