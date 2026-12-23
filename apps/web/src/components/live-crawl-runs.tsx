"use client";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import type { LiveCrawlRun } from "@/lib/crawl-runs";
import { ago } from "@/lib/utils";

async function fetchRuns(): Promise<LiveCrawlRun[]> {
  const r = await fetch("/api/admin/live/crawl-runs", { cache: "no-store" });
  if (!r.ok) throw new Error(`could not load crawl runs (${r.status})`);
  return r.json();
}

function Rows({ data, stale }: { data: LiveCrawlRun[]; stale: boolean }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Company</th><th>Status</th><th>Via</th><th>Worker</th><th className="text-right">Found</th><th className="text-right">New</th><th className="text-right">Closed</th><th className="pl-6">When</th></tr></thead>
        <tbody className="divide-y">
          {data.map((r) => (
            <tr key={r.id}>
              <td className="py-1.5">{r.company ?? "–"}</td>
              <td><Badge tone={r.status === "ok" ? "ok" : r.status === "running" ? "primary" : "bad"}>{r.status}</Badge></td>
              <td className="text-xs">{r.via ?? "–"}</td>
              <td className="text-xs">{r.worker}</td>
              <td className="text-right tabular-nums">{r.jobsFound ?? "–"}</td>
              <td className="text-right tabular-nums">{r.jobsNew ?? "–"}</td>
              <td className="text-right tabular-nums">{r.jobsClosed ?? "–"}</td>
              <td className="pl-6 text-xs text-muted-foreground">{ago(r.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stale && <p role="status" className="mt-1 text-xs text-muted-foreground">Reconnecting…</p>}
    </div>
  );
}

/** Recent crawl runs, refreshed every 5 seconds while this page is open and visible. */
export function LiveCrawlRuns() {
  const { data, error } = useQuery({ queryKey: ["admin", "crawl-runs"], queryFn: fetchRuns, refetchInterval: 5000 });
  return (
    <Card>
      <div className="flex items-center justify-between">
        <CardTitle>Recent crawl runs</CardTitle>
        <Badge tone="primary">live</Badge>
      </div>
      {data ? <Rows data={data} stale={!!error} /> : error ? <p role="alert" className="mt-2 text-sm text-bad">{error.message}</p> : <p className="mt-2 text-sm text-muted-foreground">Loading…</p>}
    </Card>
  );
}
