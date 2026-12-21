import { hardFilter, profileEmbeddingText, scoreMatch, type CompanyKind, type MatchJob, type MatchProfile, type Track } from "@job-radar/core";
import { and, companies, eq, gt, inArray, isNotNull, isNull, jobs, matches, not, profiles, sql } from "@job-radar/db";
import type { Deps } from "./deps";
import { info } from "./log";

const KEEP_TOP = 200;
const MIN_SCORE = 15; // low enough that thin profiles still see their closest jobs (ranked low)

type Candidate = {
  id: string; title: string; skills: string[]; cities: string[]; workplace: string; remoteIndia: boolean; track: Track;
  minYears: number | null; salaryMaxLpa: number | null; firstSeenAt: Date; postedAt: Date | null; embedding: number[] | null; kind: CompanyKind;
};

/** Every verified-open, fresher-eligible job. Loaded once per batch, not once per user (Neon egress + compute). */
export async function loadCandidates(deps: Deps): Promise<Candidate[]> {
  return deps.db
    .select({
      id: jobs.id, title: jobs.title, skills: jobs.skills, cities: jobs.cities, workplace: jobs.workplace, remoteIndia: jobs.remoteIndia,
      track: jobs.track, minYears: jobs.minYears, salaryMaxLpa: jobs.salaryMaxLpa, firstSeenAt: jobs.firstSeenAt, postedAt: jobs.postedAt,
      embedding: jobs.embedding, kind: companies.kind,
    })
    .from(jobs)
    .innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(and(eq(jobs.status, "open"), eq(jobs.freshersEligible, true), eq(jobs.hiddenByReports, false), gt(jobs.lastVerifiedAt, sql`now() - interval '72 hours'`))) as Promise<Candidate[]>;
}

const same = (a: string[] | null, b: string[]) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

/** Recompute one user's matches. Only rows whose score/reasons changed are written. */
export async function recomputeProfile(deps: Deps, userId: string, shared?: Candidate[]) {
  const [p] = await deps.db.select().from(profiles).where(eq(profiles.userId, userId));
  if (!p) return { skipped: "no profile" };
  if (!p.consentAt || p.consentWithdrawnAt) {
    await deps.db.delete(matches).where(eq(matches.userId, userId));
    return { skipped: "no consent" };
  }

  // Profile embedding only changes when the profile does; re-embed only then (or if missing).
  let embedding = p.embedding ?? null;
  const profileChanged = !p.matchesProfileVersion || p.matchesProfileVersion.getTime() < p.updatedAt.getTime();
  if (!embedding || profileChanged) {
    const vec = await deps.embed([profileEmbeddingText({ skills: p.skills, tracks: p.tracks, projects: p.projects, education: p.education })]).catch(() => null);
    if (vec?.[0]) {
      embedding = vec[0];
      await deps.db.update(profiles).set({ embedding }).where(eq(profiles.userId, userId));
    }
  }

  const rows = shared ?? (await loadCandidates(deps));
  const prof: MatchProfile = {
    skills: p.skills, experienceMonths: p.experienceMonths, cities: p.cities, remoteOk: p.remoteOk, tracks: p.tracks as Track[],
    minPayLpa: p.minPayLpa, avoidKinds: p.avoidKinds as CompanyKind[], embedding,
  };
  const now = new Date();
  const scored = rows
    .map((r) => {
      const j: MatchJob = { ...r, companyKind: r.kind, embedding: r.embedding ?? null };
      return hardFilter(prof, j) ? null : { jobId: r.id, ...scoreMatch(prof, j, now) };
    })
    .filter((x): x is NonNullable<typeof x> => !!x && x.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, KEEP_TOP);

  const existing = await deps.db.select({ jobId: matches.jobId, score: matches.score, reasons: matches.reasons, gaps: matches.gaps, dismissedAt: matches.dismissedAt }).from(matches).where(eq(matches.userId, userId));
  const prev = new Map(existing.map((e) => [e.jobId, e]));
  const keep = new Set(scored.map((s) => s.jobId));
  const stale = existing.filter((e) => !e.dismissedAt && !keep.has(e.jobId)).map((e) => e.jobId);
  const changed = scored.filter((s) => {
    const e = prev.get(s.jobId);
    return !e || e.score !== s.score || !same(e.reasons, s.reasons) || !same(e.gaps, s.gaps);
  });

  await deps.db.transaction(async (tx) => {
    // Dismissed rows are kept so a dismissed job never comes back.
    if (stale.length) await tx.delete(matches).where(and(eq(matches.userId, userId), inArray(matches.jobId, stale)));
    for (const s of changed) {
      const v = { score: s.score, skillScore: s.skillScore, semanticScore: s.semanticScore, freshnessScore: s.freshnessScore, companyScore: s.companyScore, reasons: s.reasons, gaps: s.gaps, computedAt: now };
      await tx.insert(matches).values({ userId, jobId: s.jobId, ...v }).onConflictDoUpdate({ target: [matches.userId, matches.jobId], set: v });
    }
    await tx.update(profiles).set({ matchesComputedAt: now, matchesProfileVersion: p.updatedAt }).where(eq(profiles.userId, userId));
  });
  info("match:profile", { userId, candidates: rows.length, kept: scored.length, written: changed.length, removed: stale.length });
  return { candidates: rows.length, kept: scored.length, written: changed.length };
}

/** After crawls: refresh onboarded, consenting users who used the app in the last 30 days. */
export async function recomputeAll(deps: Deps) {
  const users = await deps.db
    .select({ id: profiles.userId })
    .from(profiles)
    .where(and(isNotNull(profiles.onboardedAt), isNotNull(profiles.consentAt), isNull(profiles.consentWithdrawnAt), sql`coalesce(${profiles.lastActiveAt}, ${profiles.updatedAt}) > now() - interval '30 days'`));
  if (!users.length) return { users: 0 };
  const shared = await loadCandidates(deps);
  for (const u of users) await recomputeProfile(deps, u.id, shared);
  return { users: users.length, candidates: shared.length };
}
