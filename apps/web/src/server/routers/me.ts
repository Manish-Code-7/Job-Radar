import { COMPANY_KINDS, displayBadge, TRACKS } from "@job-radar/core";
import { and, companies, consentRecords, deletionRequests, desc, eq, gt, gte, inArray, isNull, jobs, matches, profiles, sql } from "@job-radar/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { enqueue } from "@/lib/boss";
import { CONSENT_PURPOSES, CONSENT_VERSION, ensureProfile } from "@/lib/profile";
import { deleteResume } from "@/lib/storage";
import { router, userProcedure } from "../trpc";

const CITIES = ["Bengaluru", "Hyderabad", "Pune", "Chennai", "Mumbai", "Delhi NCR", "Kolkata", "Ahmedabad", "Kochi", "Thiruvananthapuram", "Coimbatore", "Mysuru", "Jaipur", "Chandigarh", "Indore"] as const;

async function recompute(userId: string) {
  // No de-duplication: each save must be followed by a recompute that sees it (the job is idempotent).
  await enqueue("match:profile", { userId });
}

export const meRouter = router({
  /** Profile + onboarding state. Creates the profile row on first call. */
  get: userProcedure.query(async ({ ctx }) => {
    const p = await ensureProfile(ctx.session.user);
    const { embedding: _e, ...rest } = p;
    return { profile: rest, consentVersion: CONSENT_VERSION, consentPurposes: CONSENT_PURPOSES, cities: CITIES };
  }),

  giveConsent: userProcedure.input(z.object({ version: z.literal(CONSENT_VERSION) })).mutation(async ({ ctx }) => {
    const u = ctx.session.user;
    await ensureProfile(u);
    const now = new Date();
    await ctx.db.insert(consentRecords).values({ userId: u.id, action: "granted", version: CONSENT_VERSION, purposes: CONSENT_PURPOSES });
    await ctx.db.update(profiles).set({ consentVersion: CONSENT_VERSION, consentAt: now, consentWithdrawnAt: null, updatedAt: now }).where(eq(profiles.userId, u.id));
    return { ok: true };
  }),

  /** Save the reviewed resume data (the user can edit everything we parsed). */
  saveResumeData: userProcedure
    .input(
      z.object({
        name: z.string().max(100).optional(),
        skills: z.array(z.string().min(1).max(40)).max(40),
        experienceMonths: z.number().int().min(0).max(600),
        education: z.string().max(200).optional(),
        gradYear: z.number().int().min(1990).max(2040).nullable().optional(),
        projects: z.array(z.object({ title: z.string().min(1).max(120), summary: z.string().max(400).optional() })).max(10),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(profiles)
        .set({ name: input.name || null, skills: [...new Set(input.skills.map((s) => s.trim()).filter(Boolean))], experienceMonths: input.experienceMonths, education: input.education || null, gradYear: input.gradYear ?? null, projects: input.projects, updatedAt: new Date() })
        .where(eq(profiles.userId, ctx.session.user.id));
      await recompute(ctx.session.user.id);
      return { ok: true };
    }),

  savePreferences: userProcedure
    .input(
      z.object({
        cities: z.array(z.enum(CITIES)).max(15),
        remoteOk: z.boolean(),
        tracks: z.array(z.enum(TRACKS)).max(7),
        minPayLpa: z.number().min(0).max(100).nullable(),
        avoidKinds: z.array(z.enum(COMPANY_KINDS)).max(6),
        finishOnboarding: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const p = await ensureProfile(ctx.session.user);
      if (!p.consentAt || p.consentWithdrawnAt) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Consent is needed first" });
      const { finishOnboarding, ...prefs } = input;
      await ctx.db.update(profiles).set({ ...prefs, ...(finishOnboarding ? { onboardedAt: p.onboardedAt ?? new Date() } : {}), updatedAt: new Date() }).where(eq(profiles.userId, p.userId));
      await recompute(p.userId);
      return { ok: true };
    }),

  /** Matched jobs. Only jobs verified open in the last 72h are shown; the badge says how fresh the check is. */
  feed: userProcedure
    .input(
      z.object({
        track: z.enum(TRACKS).optional(),
        city: z.string().max(40).optional(),
        remoteOnly: z.boolean().optional(),
        sort: z.enum(["best", "newest"]).default("best"),
        minStrength: z.enum(["all", "good", "strong"]).default("all"),
        q: z.string().trim().max(60).optional(),
        limit: z.number().int().min(1).max(100).default(30),
      }),
    )
    .query(async ({ ctx, input }) => {
      const p = await ensureProfile(ctx.session.user);
      // At most one write per hour: marks the user active so hourly matching keeps them fresh.
      if (!p.lastActiveAt || Date.now() - p.lastActiveAt.getTime() > 3600_000) {
        await ctx.db.update(profiles).set({ lastActiveAt: new Date() }).where(eq(profiles.userId, p.userId));
        // Back after 30+ idle days: matching skipped them, so refresh now.
        if (p.onboardedAt && (!p.matchesComputedAt || Date.now() - p.matchesComputedAt.getTime() > 6 * 3600_000)) await recompute(p.userId).catch(() => {});
      }
      const rows = await ctx.db
        .select({
          jobId: jobs.id,
          companyId: companies.id,
          title: jobs.title,
          company: companies.name,
          companyKind: companies.kind,
          summary: jobs.summary,
          cities: jobs.cities,
          workplace: jobs.workplace,
          remoteIndia: jobs.remoteIndia,
          track: jobs.track,
          skills: jobs.skills,
          minYears: jobs.minYears,
          maxYears: jobs.maxYears,
          salaryText: jobs.salaryText,
          status: jobs.status,
          lastVerifiedAt: jobs.lastVerifiedAt,
          firstSeenAt: jobs.firstSeenAt,
          flags: jobs.flags,
          classifierVersion: jobs.classifierVersion,
          score: matches.score,
          reasons: matches.reasons,
          gaps: matches.gaps,
        })
        .from(matches)
        .innerJoin(jobs, eq(jobs.id, matches.jobId))
        .innerJoin(companies, eq(companies.id, jobs.companyId))
        .where(
          and(
            eq(matches.userId, p.userId),
            isNull(matches.dismissedAt),
            eq(jobs.status, "open"),
            eq(jobs.hiddenByReports, false),
            gt(jobs.lastVerifiedAt, sql`now() - interval '72 hours'`),
            input.track ? eq(jobs.track, input.track) : undefined,
            input.city ? sql`${input.city} = any(${jobs.cities})` : undefined,
            input.remoteOnly ? sql`(${jobs.remoteIndia} or ${jobs.workplace} = 'remote')` : undefined,
            p.hiddenCompanies.length ? sql`not (${companies.id}::text = any(${p.hiddenCompanies}))` : undefined,
            input.minStrength === "strong" ? gte(matches.score, 75) : input.minStrength === "good" ? gte(matches.score, 55) : undefined,
            input.q ? sql`(${jobs.title} ilike ${"%" + input.q.replace(/[%_]/g, "") + "%"} or ${companies.name} ilike ${"%" + input.q.replace(/[%_]/g, "") + "%"})` : undefined,
          ),
        )
        .orderBy(input.sort === "newest" ? desc(jobs.firstSeenAt) : desc(matches.score))
        .limit(Math.min(300, input.limit * 6)); // over-fetch, then spread companies out below
      const mine = new Set(p.skills.map((s) => s.toLowerCase()));
      // Same role posted several times (separate requisitions, or the same job in several cities):
      // show one card with every opening instead of near-identical duplicates.
      const groupKey = (r: (typeof rows)[number]) => `${r.companyId}|${r.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
      const groups = new Map<string, { best: (typeof rows)[number]; openings: { jobId: string; cities: string[] }[] }>();
      for (const r of rows) {
        const k = groupKey(r);
        const g = groups.get(k);
        if (!g) groups.set(k, { best: r, openings: [{ jobId: r.jobId, cities: r.cities }] });
        else g.openings.push({ jobId: r.jobId, cities: r.cities });
      }
      const deduped = [...groups.values()].map((g) => ({ ...g.best, openings: g.openings }));
      // Company variety: each further job from the same company ranks a little lower, so the top of the
      // feed mixes employers instead of showing one big company's whole board. Displayed scores are unchanged.
      const seen = new Map<string, number>();
      const ranked = deduped
        .map((r, i) => {
          const k = seen.get(r.company) ?? 0;
          seen.set(r.company, k + 1);
          const base = input.sort === "newest" ? -i : r.score;
          return { r, key: base - k * (input.sort === "newest" ? 4 : 8) };
        })
        .sort((a, b) => b.key - a.key)
        .slice(0, input.limit)
        .map((x) => x.r);
      return {
        computedAt: p.matchesComputedAt,
        profileUpdatedAt: p.updatedAt,
        upToDate: !!p.matchesProfileVersion && p.matchesProfileVersion.getTime() >= p.updatedAt.getTime(),
        jobs: ranked.map((r) => ({ ...r, badge: displayBadge(r.status, r.lastVerifiedAt), matchedSkills: r.skills.filter((s) => mine.has(s.toLowerCase())) })),
      };
    }),

  /** "Not for me". Dismisses every opening on the card; "company" also hides that company from now on. */
  dismiss: userProcedure
    .input(z.object({ jobIds: z.array(z.string().uuid()).min(1).max(50), reason: z.enum(["field", "seniority", "location", "company", "other"]).optional(), companyId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      const uid = ctx.session.user.id;
      await ctx.db.update(matches).set({ dismissedAt: new Date(), dismissReason: input.reason ?? null }).where(and(eq(matches.userId, uid), inArray(matches.jobId, input.jobIds)));
      if (input.reason === "company" && input.companyId) {
        await ctx.db.update(profiles).set({ hiddenCompanies: sql`array(select distinct unnest(${profiles.hiddenCompanies} || array[${input.companyId}]::text[]))` }).where(eq(profiles.userId, uid));
      }
      return { ok: true };
    }),

  /** Companies the user hid, for Settings → "Hidden companies". */
  hiddenCompanies: userProcedure.query(async ({ ctx }) => {
    const p = await ensureProfile(ctx.session.user);
    if (!p.hiddenCompanies.length) return [];
    return ctx.db.select({ id: companies.id, name: companies.name }).from(companies).where(inArray(companies.id, p.hiddenCompanies)).orderBy(companies.name);
  }),

  unhideCompany: userProcedure.input(z.object({ companyId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    await ctx.db.update(profiles).set({ hiddenCompanies: sql`array_remove(${profiles.hiddenCompanies}, ${input.companyId})` }).where(eq(profiles.userId, ctx.session.user.id));
    return { ok: true };
  }),

  refreshMatches: userProcedure.mutation(async ({ ctx }) => {
    await recompute(ctx.session.user.id);
    return { queued: true };
  }),

  /** Withdraw consent: stop processing, delete resume + derived data and matches. The account stays. */
  withdrawConsent: userProcedure.mutation(async ({ ctx }) => {
    const p = await ensureProfile(ctx.session.user);
    if (p.resumeKey) await deleteResume(p.resumeKey).catch(() => {});
    await ctx.db.delete(matches).where(eq(matches.userId, p.userId));
    await ctx.db.insert(consentRecords).values({ userId: p.userId, action: "withdrawn", version: p.consentVersion ?? CONSENT_VERSION });
    await ctx.db
      .update(profiles)
      .set({ consentWithdrawnAt: new Date(), resumeKey: null, resumeUploadedAt: null, skills: [], projects: [], education: null, gradYear: null, experienceMonths: 0, embedding: null, onboardedAt: null, matchesComputedAt: null, updatedAt: new Date() })
      .where(eq(profiles.userId, p.userId));
    return { ok: true };
  }),

  /** Delete account: our data now (resume, profile, matches); the Neon Auth identity within 7 days. */
  deleteAccount: userProcedure.input(z.object({ confirm: z.literal("DELETE") })).mutation(async ({ ctx }) => {
    const u = ctx.session.user;
    const [p] = await ctx.db.select().from(profiles).where(eq(profiles.userId, u.id));
    if (p?.resumeKey) await deleteResume(p.resumeKey).catch(() => {});
    await ctx.db.delete(matches).where(eq(matches.userId, u.id));
    await ctx.db.delete(profiles).where(eq(profiles.userId, u.id));
    await ctx.db.insert(deletionRequests).values({ userId: u.id, email: u.email }).onConflictDoNothing();
    await enqueue("maintenance:daily", {}, { singletonKey: "maintenance-now", singletonSeconds: 60 } as never);
    return { ok: true };
  }),
});
