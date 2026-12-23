import { requireAdmin } from "@/lib/auth";
import { recentCrawlRuns } from "@/lib/crawl-runs";

/** Recent crawl runs, polled by the admin page while it is open. */
export async function GET() {
  if (!(await requireAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json(await recentCrawlRuns(), { headers: { "cache-control": "no-store" } });
}
