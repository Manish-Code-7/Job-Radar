import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Monogram } from "@/components/logo";
import { SiteHeader } from "@/components/site-header";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function landingData() {
  try {
    const { db } = await import("@/lib/db");
    const { sql } = await import("@job-radar/db");
    const [counts, recent] = await Promise.all([
      db.execute(sql`select
        (select count(*)::int from jobs where status = 'open' and freshers_eligible and last_verified_at > now() - interval '36 hours') as jobs,
        (select count(*)::int from companies where active and not excluded) as companies`),
      // Real, recently verified fresher openings, one per company: the landing page shows the product, not a mock-up.
      db.execute(sql`select * from (
          select distinct on (c.id) j.title, c.name as company, j.cities, j.min_years, j.last_verified_at
          from jobs j join companies c on c.id = j.company_id
          where j.status = 'open' and j.freshers_eligible and j.track <> 'other' and j.last_verified_at > now() - interval '36 hours' and length(j.title) < 60
          order by c.id, j.first_seen_at desc) t
        order by last_verified_at desc limit 6`),
    ]);
    return { ...(counts.rows[0] as { jobs: number; companies: number }), recent: recent.rows as { title: string; company: string; cities: string[]; min_years: number | null; last_verified_at: string }[] };
  } catch {
    return null;
  }
}

function hoursAgo(d: string) {
  const h = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 3600_000));
  return h === 0 ? "just now" : `${h}h ago`;
}

const NEVER = [
  ["Reposts", "Agencies and consultancies copying the same role five times."],
  ["Fake fresher roles", "“Entry level” titles that quietly ask for 3–5 years."],
  ["Dead links", "Anything we can't confirm is still open gets hidden until we can."],
];
const FAQ = [
  { q: "Is it free?", a: "Yes, for job seekers." },
  { q: "Where do the jobs come from?", a: "Only the hiring company's own careers site. Never Naukri, LinkedIn, Indeed or other boards." },
  { q: "What does “checked open” mean?", a: "In the last 36 hours we loaded the company's page and the job still took applications." },
  { q: "What happens to my resume?", a: "It's encrypted and read on our own servers, never by an outside AI and never shared with employers. Delete it any time." },
];

export default async function Home({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const s = await getSession().catch(() => null);
  if (s) redirect("/feed");
  const [{ deleted }, st] = await Promise.all([searchParams, landingData()]);
  return (
    <>
      <SiteHeader />
      <main>
        {deleted && <p role="status" className="mx-auto mt-6 max-w-5xl rounded-lg bg-muted px-4 py-3 text-sm">Your account has been deleted. Thanks for trying Job Radar.</p>}

        <section className="mx-auto max-w-5xl px-4 pb-12 pt-14 sm:pt-20">
          <p className="text-sm font-medium text-primary">For freshers and 0–2 years, in India</p>
          <h1 className="mt-3 max-w-3xl text-[38px] font-semibold leading-[1.08] tracking-tight text-balance sm:text-[54px]">Jobs you can actually apply to today.</h1>
          <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-muted-foreground">
            We read company careers sites directly, check every opening is still live, and show you only the ones that fit your resume and experience.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/sign-in?next=/feed" className="inline-flex h-12 items-center gap-2 rounded-lg bg-primary px-6 text-[15px] font-medium text-primary-foreground transition-colors hover:bg-primary/90">
              See my matches<ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <span className="text-sm text-muted-foreground">Free. Two minutes with your resume.</span>
          </div>
        </section>

        {st && st.recent.length > 0 && (
          <section aria-labelledby="live-h" className="mx-auto max-w-5xl px-4 pb-16">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
              <h2 id="live-h" className="text-sm font-medium">Recently checked open</h2>
              <p className="text-sm text-muted-foreground"><b className="font-semibold text-foreground tabular-nums">{st.jobs.toLocaleString("en-IN")}</b> fresher openings across <b className="font-semibold text-foreground tabular-nums">{st.companies.toLocaleString("en-IN")}</b> companies right now</p>
            </div>
            <ul className="divide-y">
              {st.recent.map((j) => (
                <li key={j.company + j.title} className="flex items-center gap-3 py-3.5">
                  <Monogram name={j.company} className="size-9 text-xs" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{j.title}</p>
                    <p className="truncate text-sm text-muted-foreground">{j.company} · {j.cities.slice(0, 2).join(", ") || "India"}{j.min_years === 0 ? " · Freshers welcome" : ""}</p>
                  </div>
                  <span className="hidden shrink-0 text-[13px] text-muted-foreground sm:block">checked {hoursAgo(j.last_verified_at)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[13px] text-muted-foreground">Sign in to see which of these fit you, and why.</p>
          </section>
        )}

        <section id="how" aria-labelledby="how-h" className="border-t bg-card">
          <div className="mx-auto grid max-w-5xl gap-10 px-4 py-16 md:grid-cols-[1fr_1.4fr]">
            <div>
              <h2 id="how-h" className="text-[26px] font-semibold tracking-tight">What we leave out</h2>
              <p className="mt-3 text-muted-foreground">Most fresher feeds are mostly noise. This is the noise we remove before you see anything.</p>
            </div>
            <dl className="space-y-6">
              {NEVER.map(([t, d]) => (
                <div key={t} className="border-l-2 border-primary pl-4">
                  <dt className="font-medium">{t}</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-labelledby="faq-h" className="mx-auto max-w-5xl px-4 py-16">
          <h2 id="faq-h" className="text-[26px] font-semibold tracking-tight">Common questions</h2>
          <dl className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {FAQ.map(({ q, a }) => (
              <div key={q}>
                <dt className="font-medium">{q}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{a}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-10 text-sm text-muted-foreground">
            More on how we handle your data in the <Link href="/privacy" className="text-primary underline underline-offset-2">privacy notice</Link>.
          </p>
        </section>
      </main>
      <footer className="border-t">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-8 text-sm text-muted-foreground">
          <span>© {new Date().getFullYear()} Job Radar</span>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/takedown" className="hover:text-foreground">Employers: remove a listing</Link>
        </div>
      </footer>
    </>
  );
}
