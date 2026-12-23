import { BudgetRouter, FetchError, MemoryLedger, PoliteFetcher, type BrowserDriver, type HttpClient } from "@job-radar/core";
import { describe, expect, it, vi } from "vitest";
import { firecrawlBrowser, guardRefusals } from "../src/fallback";
import { pickCareersUrl } from "../src/findcareers";

const fetcher = (request: HttpClient["request"]) => new PoliteFetcher({ http: { request }, contactUrl: "https://example.com", sleep: async () => {}, maxRetries: 0 });
const page = (url: string, status: number, body = "", headers = {}) => ({ status, url, headers, body });

describe("refusal guard", () => {
  it("notices robots.txt, 403s and browser challenges, but not a missing sitemap", async () => {
    const robots = guardRefusals(fetcher(async (r) => (r.url.endsWith("robots.txt") ? page(r.url, 200, "User-agent: *\nDisallow: /jobs") : page(r.url, 200))));
    await expect(robots.http.fetch({ url: "https://a.com/jobs/1" })).rejects.toBeInstanceOf(FetchError);
    expect(robots.refused()).toMatch(/robots/);

    const forbidden = guardRefusals(fetcher(async (r) => page(r.url, r.url.endsWith("robots.txt") ? 404 : 403)));
    await expect(forbidden.http.fetch({ url: "https://b.com/sitemap.xml" })).rejects.toThrow();
    expect(forbidden.refused()).toBeUndefined();
    await expect(forbidden.http.fetch({ url: "https://b.com/careers" })).rejects.toThrow();
    expect(forbidden.refused()).toBeTruthy();

    const b = { render: async () => ({ status: 200, title: "Just a moment..." }) } as unknown as BrowserDriver;
    const g = guardRefusals(fetcher(async (r) => page(r.url, 200)), b);
    await g.browser!.render("https://c.com");
    expect(g.refused()).toBeTruthy();
  });

  it("does not flag timeouts or server errors as a refusal", async () => {
    const g = guardRefusals(fetcher(async (r) => page(r.url, r.url.endsWith("robots.txt") ? 404 : 500)));
    await expect(g.http.fetch({ url: "https://d.com/careers" })).rejects.toThrow();
    expect(g.refused()).toBeUndefined();
  });
});

describe("Firecrawl as a browser", () => {
  const make = (cap: number, refused: () => string | undefined = () => undefined, maxPages = 2) => {
    const scrape = vi.fn(async (url: string) => ({ rawHtml: '<title>Jobs</title><a href="/jobs/12345">Engineer</a>', links: ["https://x.com/jobs/12345", "https://x.com/jobs/67890"], finalUrl: url, statusCode: 200, creditsUsed: 1 }));
    const ledger = new MemoryLedger();
    const router = new BudgetRouter({ caps: { firecrawl: cap, apify: 0 } }, ledger);
    return { scrape, ledger, b: firecrawlBrowser({ firecrawl: { scrape }, router }, "c1", refused, maxPages) };
  };
  it("returns links, records the credit and stops at the page limit", async () => {
    const { b, ledger, scrape } = make(1000);
    const p = await b.render("https://x.com/careers");
    expect(p.links.map((l) => l.href)).toEqual(["https://x.com/jobs/12345", "https://x.com/jobs/67890"]);
    expect(ledger.entries).toHaveLength(1);
    await b.render("https://x.com/careers?page=2");
    await expect(b.render("https://x.com/careers?page=3")).rejects.toThrow(/page limit/);
    expect(scrape).toHaveBeenCalledTimes(2);
  });
  it("never calls Firecrawl for a site that refused us, or once the budget is gone", async () => {
    const no = make(1000, () => "robots.txt");
    await expect(no.b.render("https://x.com")).rejects.toThrow(/refused/);
    const broke = make(0);
    await expect(broke.b.render("https://x.com")).rejects.toThrow();
    expect(no.scrape).not.toHaveBeenCalled();
    expect(broke.scrape).not.toHaveBeenCalled();
  });
});

describe("careers page lookup", () => {
  it("prefers the company's own board or site and ignores job boards and lookalikes", () => {
    expect(pickCareersUrl("Plivo", [{ url: "https://www.linkedin.com/company/plivo/jobs" }, { url: "https://www.plivo.com/careers/" }])?.url).toBe("https://www.plivo.com/careers/");
    expect(pickCareersUrl("Postman", [{ url: "https://boards.greenhouse.io/postman/jobs/123" }])).toMatchObject({ ats: "greenhouse" });
    expect(pickCareersUrl("Navi", [{ url: "https://www.naukri.com/navi-jobs-careers" }, { url: "https://jobs.lever.co/othercorp" }])).toBeNull();
    expect(pickCareersUrl("Clari", [{ url: "https://careers.clarivate.com/" }])).toBeNull();
    expect(pickCareersUrl("MPL (Mobile Premier League)", [{ url: "https://mpl.org/about/careers.php" }])).toBeNull();
    expect(pickCareersUrl("LeadSquared", [{ url: "https://leadsquaredhrms.darwinbox.in/ms/candidate/careers" }])).toMatchObject({ ats: "darwinbox" });
  });
});
