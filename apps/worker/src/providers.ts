import type { ApifyAtsInput, ApifyLike, FirecrawlLike } from "@job-radar/core";
import { ApifyClient } from "apify-client";
import { env } from "./env";

const FIRECRAWL = "https://api.firecrawl.dev/v2";

/** Firecrawl v2 REST. Free plan: 1,000 credits/month, 2 concurrent. Only ever called through the BudgetRouter. */
export function makeFirecrawl(): FirecrawlLike | undefined {
  const key = env.FIRECRAWL_API_KEY;
  if (!key) return undefined;
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(`${FIRECRAWL}/${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & { success?: boolean; error?: string };
    // The status lets the router retry 429s; the key is never part of the message.
    if (!res.ok || json.success === false) throw Object.assign(new Error(`firecrawl ${path}: ${json.error ?? `HTTP ${res.status}`}`), { status: res.status });
    return json;
  };
  return {
    async scrape(url, opts) {
      const { data } = await post<{ data: { markdown?: string; rawHtml?: string; links?: string[]; json?: unknown; metadata?: { statusCode?: number; url?: string; sourceURL?: string; creditsUsed?: number } } }>("scrape", {
        url,
        formats: opts.formats.map((f) => (f === "json" ? { type: "json", schema: opts.jsonSchema } : f)),
        maxAge: 0, // v2 serves pages up to 2 days old by default; we promise "checked open", so always fetch live
        proxy: "basic", // never the stealth proxy: a site that blocks bots has said no (and it costs 5x)
        timeout: 30_000,
        ...(opts.waitMs ? { waitFor: opts.waitMs } : {}),
      });
      const md = data.metadata;
      return {
        markdown: data.markdown,
        rawHtml: data.rawHtml,
        links: data.links,
        json: data.json,
        statusCode: md?.statusCode,
        finalUrl: md?.url ?? md?.sourceURL,
        creditsUsed: md?.creditsUsed ?? (opts.formats.includes("json") ? 5 : 1),
      };
    },
    async search(query, limit, excludeDomains) {
      const r = await post<{ data?: { web?: { url: string; title?: string }[] }; creditsUsed?: number }>("search", { query, limit, sources: ["web"], ...(excludeDomains?.length ? { excludeDomains } : {}) });
      return { results: r.data?.web ?? [], creditsUsed: r.creditsUsed ?? 2 };
    },
  };
}

/** Apify free plan ($5/month): a pay-per-result ATS actor for tenants that block our own adapter. */
export function makeApify(): ApifyLike | undefined {
  if (!env.APIFY_TOKEN || !env.APIFY_ATS_ACTOR_ID) return undefined;
  const client = new ApifyClient({ token: env.APIFY_TOKEN });
  return {
    async runAtsActor(input: ApifyAtsInput) {
      const run = await client.actor(env.APIFY_ATS_ACTOR_ID!).call(input, { waitSecs: 600, memory: 1024 });
      const { items } = await client.dataset(run.defaultDatasetId).listItems({ limit: input.maxJobsPerCompany * Math.max(1, input.queries.length) });
      // Re-read the run: usage is final only after it finishes.
      const final = await client.run(run.id).get();
      return { items, usageTotalUsd: Number((final as { usageTotalUsd?: number } | undefined)?.usageTotalUsd ?? 0) };
    },
  };
}
