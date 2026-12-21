import "server-only";
import PgBoss from "pg-boss";

const g = globalThis as unknown as { __boss?: Promise<PgBoss> };

/** Producer-only pg-boss client: the web app enqueues; the worker processes. */
export function boss(): Promise<PgBoss> {
  g.__boss ??= (async () => {
    // Direct connection: pg-boss relies on session-level behaviour that the Neon pooler (PgBouncer) does not keep.
    const b = new PgBoss({ connectionString: process.env.QUEUE_DATABASE_URL ?? process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL!, schema: "pgboss", supervise: false, schedule: false, migrate: false, max: 2 });
    b.on("error", (e) => console.error("pg-boss", e.message));
    await b.start();
    return b;
  })();
  return g.__boss;
}

export async function enqueue(queue: string, data: object, opts: PgBoss.SendOptions = {}) {
  const b = await boss();
  await b.createQueue(queue).catch(() => {});
  return b.send(queue, data, opts);
}
