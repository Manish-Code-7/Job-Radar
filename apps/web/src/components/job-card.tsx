"use client";
import { AlertCircle, ArrowUpRight, Check, ChevronDown, Clock, Flag, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Monogram } from "./logo";

export type DismissReason = "field" | "seniority" | "location" | "company" | "other";

export interface FeedJob {
  jobId: string;
  companyId: string;
  openings: { jobId: string; cities: string[] }[];
  title: string;
  company: string;
  summary: string | null;
  classifierVersion?: string | null;
  cities: string[];
  workplace: string;
  remoteIndia: boolean;
  track: string;
  skills: string[];
  matchedSkills: string[];
  minYears: number | null;
  maxYears: number | null;
  salaryText: string | null;
  firstSeenAt?: string | Date;
  score: number;
  reasons: string[];
  gaps: string[];
  badge: { badge: "verified" | "rechecking" | "hidden"; hoursAgo?: number };
}

const TRACK_LABEL: Record<string, string> = { software: "Software", ai_ml: "AI / ML", devops: "DevOps / SRE", data: "Data", qa: "QA", hardware: "Embedded & VLSI", other: "Other" };

function place(j: FeedJob) {
  if (j.remoteIndia || j.workplace === "remote") return j.cities.length ? `Remote or ${j.cities[0]}` : "Remote";
  const c = j.cities.length > 2 ? `${j.cities.slice(0, 2).join(", ")} +${j.cities.length - 2}` : j.cities.join(", ") || "India";
  return j.workplace === "hybrid" ? `${c} · Hybrid` : c;
}
function experience(j: FeedJob): { text: string; tone: "good" | "warn" | "plain" } {
  if (j.minYears == null) return { text: "Experience not stated", tone: "plain" };
  if (j.minYears === 0) return { text: "Freshers welcome", tone: "good" };
  return { text: j.maxYears != null ? `${j.minYears}–${j.maxYears} yrs` : `${j.minYears}+ yrs`, tone: "plain" };
}
function strength(score: number) {
  if (score >= 75) return { label: "Strong", ring: "text-ok", soft: "bg-ok-soft" };
  if (score >= 55) return { label: "Good", ring: "text-primary", soft: "bg-primary-soft" };
  return { label: "Fair", ring: "text-muted-foreground", soft: "bg-muted" };
}
const isNew = (d?: string | Date) => !!d && Date.now() - new Date(d).getTime() < 48 * 3600_000;

const REASONS: { id: DismissReason; label: (company: string) => string }[] = [
  { id: "field", label: () => "Not my field" },
  { id: "seniority", label: () => "Too senior" },
  { id: "location", label: () => "Wrong location" },
  { id: "company", label: (c) => `Hide ${c}` },
  { id: "other", label: () => "Other" },
];

/** Score as a small ring: reads at a glance, takes one line of height. */
function ScoreRing({ score }: { score: number }) {
  const s = strength(score);
  const r = 17;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex shrink-0 flex-col items-center" title={`${s.label} match, ${score} of 100`}>
      <svg viewBox="0 0 40 40" className={cn("size-11 -rotate-90", s.ring)} aria-hidden="true">
        <circle cx="20" cy="20" r={r} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="3.5" />
        <circle cx="20" cy="20" r={r} fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
        <text x="20" y="20" transform="rotate(90 20 20)" textAnchor="middle" dominantBaseline="central" className="fill-foreground text-[11px] font-semibold tabular-nums">{score}</text>
      </svg>
      <span className={cn("mt-0.5 text-[11px] font-medium", s.ring)}>{s.label}</span>
      <span className="sr-only">{s.label} match, {score} out of 100</span>
    </div>
  );
}

export function JobCard({ job, onDismiss }: { job: FeedJob; onDismiss: (jobIds: string[], reason: DismissReason, companyId: string) => void }) {
  const [reported, setReported] = useState(false);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const many = job.openings.length > 1;
  const mine = new Set(job.matchedSkills.map((s) => s.toLowerCase()));
  const uniqueSkills = [...new Map(job.skills.map((s) => [s.toLowerCase(), s])).values()];
  const matched = uniqueSkills.filter((s) => mine.has(s.toLowerCase()));
  const exp = experience(job);
  const stretch = job.reasons.find((r) => /stretch/i.test(r));
  const aiSummary = job.summary && job.classifierVersion?.includes("+ai");
  const detailsId = `d-${job.jobId}`;

  return (
    <article className="rounded-xl border bg-card transition-colors hover:border-primary/40" aria-labelledby={`t-${job.jobId}`}>
      <div className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <Monogram name={job.company} className="size-10 text-sm" />
          <div className="min-w-0 flex-1">
            <h3 id={`t-${job.jobId}`} className="text-[15.5px] font-semibold leading-snug text-pretty">
              {job.title}
              {isNew(job.firstSeenAt) && <span className="ml-2 inline-block translate-y-[-1px] rounded bg-primary px-1.5 py-px align-middle text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">New</span>}
            </h3>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              <span className="font-medium text-foreground/80">{job.company}</span> · {place(job)}
            </p>
          </div>
          <ScoreRing score={job.score} />
        </div>

        <ul className="mt-3 flex flex-wrap items-center gap-1.5 text-xs" aria-label="Job facts">
          <li className={cn("rounded-md px-2 py-1 font-medium", exp.tone === "good" ? "bg-ok-soft text-ok" : stretch ? "bg-warn-soft text-warn" : "bg-muted text-muted-foreground")}>
            {stretch && <AlertCircle className="mr-1 inline size-3 align-[-2px]" aria-hidden="true" />}
            {exp.text}
          </li>
          <li className="rounded-md bg-muted px-2 py-1 text-muted-foreground">{TRACK_LABEL[job.track] ?? job.track}</li>
          {job.salaryText && <li className="rounded-md bg-muted px-2 py-1 text-muted-foreground">{job.salaryText}</li>}
          {job.badge.badge === "rechecking" && (
            <li className="inline-flex items-center gap-1 rounded-md bg-warn-soft px-2 py-1 font-medium text-warn"><Clock className="size-3" aria-hidden="true" />Rechecking link</li>
          )}
        </ul>

        <p className="mt-3 text-sm">
          {matched.length ? (
            <>
              <span className="font-medium">Matches {matched.length} of {uniqueSkills.length} skills</span>
              <span className="text-muted-foreground">: {matched.slice(0, 4).join(", ")}{matched.length > 4 ? ` +${matched.length - 4}` : ""}</span>
            </>
          ) : uniqueSkills.length ? (
            <span className="text-muted-foreground">None of your listed skills, but similar to your projects</span>
          ) : (
            <span className="text-muted-foreground">Skills not listed. Matched on your profile</span>
          )}
        </p>
      </div>

      {open && (
        <div id={detailsId} className="space-y-3 border-t bg-background/60 px-4 py-3.5 text-sm sm:px-5">
          {job.reasons.some((r) => !/not stated/i.test(r)) && (
            <ul className="space-y-1.5" aria-label="Why this fits you">
              {job.reasons.filter((r) => !/not stated/i.test(r)).map((r) => (
                <li key={r} className="flex items-start gap-2">
                  {/stretch/i.test(r) ? <AlertCircle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" /> : <Check className={cn("mt-0.5 size-4 shrink-0", /not stated/i.test(r) ? "text-muted-foreground" : "text-ok")} aria-hidden="true" />}
                  <span className={/not stated/i.test(r) ? "text-muted-foreground" : undefined}>{r}</span>
                </li>
              ))}
            </ul>
          )}
          {job.gaps.length > 0 && (
            <p><span className="font-medium">Worth learning for this role:</span> <span className="text-muted-foreground">{job.gaps.join(", ")}</span></p>
          )}
          {aiSummary && <p className="leading-relaxed text-muted-foreground">{job.summary}</p>}
          {many && (
            <div>
              <p className="font-medium">{job.openings.length} openings for this role</p>
              <ul className="mt-1 divide-y rounded-lg border bg-card">
                {job.openings.map((o, i) => (
                  <li key={o.jobId}>
                    <a href={`/api/jobs/${o.jobId}/go`} target="_blank" rel="noopener" className="flex min-h-11 items-center justify-between gap-3 px-3 hover:bg-muted">
                      <span>{o.cities.join(", ") || "India"} <span className="text-muted-foreground">· opening {i + 1}</span></span>
                      <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {job.badge.badge === "verified" && (
            <p className="text-[13px] text-muted-foreground">Link checked {job.badge.hoursAgo === 0 ? "within the hour" : `${job.badge.hoursAgo}h ago`} on {job.company}&apos;s own careers site.</p>
          )}
          <button
            type="button"
            disabled={reported}
            onClick={async () => {
              setReported(true);
              await fetch(`/api/jobs/${job.jobId}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
            }}
            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:cursor-default disabled:no-underline"
          >
            <Flag className="size-3.5" aria-hidden="true" />
            {reported ? "Thanks, we're rechecking this link" : "Link not working? Tell us"}
          </button>
        </div>
      )}

      {asking && (
        <div className="border-t px-4 py-3 sm:px-5" role="group" aria-label="Why is this not for you?">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Why not? <span className="font-normal text-muted-foreground">Helps tune your matches.</span></p>
            <button type="button" onClick={() => setAsking(false)} aria-label="Cancel" className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-muted"><X className="size-4" aria-hidden="true" /></button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <button key={r.id} type="button" onClick={() => onDismiss(job.openings.map((o) => o.jobId), r.id, job.companyId)} className="h-9 max-w-full cursor-pointer truncate rounded-full border bg-card px-3 text-sm hover:border-primary hover:text-primary">
                {r.label(job.company)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t px-4 py-3 sm:px-5">
        <a
          href={`/api/jobs/${(job.openings[0] ?? job).jobId}/go`}
          target="_blank"
          rel="noopener"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Apply<span className="sr-only"> for {job.title} on {job.company}&apos;s site (opens in a new tab)</span>
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </a>
        <button type="button" onClick={() => setAsking((v) => !v)} aria-expanded={asking} className="inline-flex h-10 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
          Not for me<span className="sr-only">: {job.title} at {job.company}</span>
        </button>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={detailsId} className="ml-auto inline-flex h-10 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 text-sm text-primary hover:bg-primary-soft">
          {many ? <>{job.openings.length} openings<span className="hidden sm:inline"> · why</span></> : "Why this match"}
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
