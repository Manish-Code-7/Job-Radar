import { DeniedError, extractLinks, htmlToText, isFetchError, Priority, type BrowserDriver, type PoliteFetcher, type RenderedPage } from "@job-radar/core";
import type { Deps } from "./deps";

/** A site saying no: robots.txt, 401/403/429, a bot challenge. Firecrawl is for pages we fail to read, never for these. */
const CHALLENGE = /just a moment|access denied|attention required|verify you are (a )?human|pardon our interruption/i;
export const isRefusalStatus = (s: number | null | undefined) => s === 401 || s === 403 || s === 429;

export interface Guard {
  http: PoliteFetcher;
  browser?: BrowserDriver;
  /** Set once the site has refused us; the reason, for logs. */
  refused(): string | undefined;
}

/** Wrap our own fetcher and browser so we notice when a site refuses us. Behaviour is otherwise unchanged. */
export function guardRefusals(http: PoliteFetcher, browser?: BrowserDriver): Guard {
  let reason: string | undefined;
  const guarded = Object.create(http) as PoliteFetcher;
  guarded.fetch = async (req) => {
    // Many sites answer 403 for a sitemap that simply does not exist, so that one is not a refusal.
    const counts = !/sitemap[^/]*\.xml/i.test(req.url);
    try {
      const res = await http.fetch(req);
      if (counts && isRefusalStatus(res.status)) reason ??= `HTTP ${res.status}`;
      return res;
    } catch (e) {
      if (counts && isFetchError(e) && (e.kind === "robots_disallowed" || e.kind === "blocked" || e.kind === "circuit_open" || isRefusalStatus(e.status))) reason ??= e.message;
      throw e;
    }
  };
  guarded.isAllowed = async (url) => {
    const ok = await http.isAllowed(url);
    if (!ok) reason ??= "robots.txt";
    return ok;
  };
  return {
    http: guarded,
    browser: browser && {
      async render(url, opts) {
        const p = await browser.render(url, opts);
        if (isRefusalStatus(p.status) || CHALLENGE.test(p.title)) reason ??= `browser: ${p.status} ${p.title}`.trim();
        return p;
      },
      applyProbe: (url) => browser.applyProbe(url),
    },
    refused: () => reason,
  };
}

/**
 * Firecrawl in the shape of our browser, so every existing adapter can use it unchanged.
 * Each page is one credit, checked against the budget; stops if the site refuses us.
 */
export function firecrawlBrowser(deps: Pick<Deps, "firecrawl" | "router">, companyId: string, refused: () => string | undefined, maxPages: number): BrowserDriver {
  let pages = 0;
  return {
    async render(url): Promise<RenderedPage> {
      const no = refused();
      if (no) throw new DeniedError(`site refused us (${no})`);
      if (++pages > maxPages) throw new DeniedError(`page limit for this crawl (${maxPages}) reached`);
      const r = await deps.router.spend({
        provider: "firecrawl",
        estimate: 1,
        priority: Priority.Onboarding,
        task: "list",
        companyId,
        url,
        cacheKey: `render:${url}`,
        async call() {
          const v = await deps.firecrawl!.scrape(url, { formats: ["links", "rawHtml"], waitMs: 3000 });
          return { value: v, units: v.creditsUsed ?? 1 };
        },
      });
      if (r.status === "denied") throw new DeniedError(r.reason);
      if (r.status === "failed") throw new Error(r.error);
      const html = r.value.rawHtml ?? "";
      const finalUrl = r.value.finalUrl ?? url;
      const title = html.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim() ?? "";
      if (isRefusalStatus(r.value.statusCode) || CHALLENGE.test(title)) throw new DeniedError(`site refused Firecrawl (${r.value.statusCode})`);
      const links = extractLinks(html, finalUrl);
      const seen = new Set(links.map((l) => l.href));
      return {
        requestedUrl: url,
        finalUrl,
        status: r.value.statusCode ?? 200,
        html,
        text: htmlToText(html),
        title,
        links: [...links, ...(r.value.links ?? []).filter((h) => !seen.has(h)).map((href) => ({ href, text: "" }))],
        requestUrls: [],
        frameUrls: [],
        json: [],
      };
    },
    applyProbe: async () => ({ outcome: "error", detail: "not supported" }),
  };
}
