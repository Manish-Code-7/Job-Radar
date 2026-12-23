import type PgBoss from "pg-boss";
import { warn } from "./log";

/**
 * Health heartbeats, stored in the queue database and read by the public /api/health.
 * Keys: worker (alive), database (last good query), crawl (last successful crawl); ops/postgres/pgbackup.sh
 * adds wal, backup and restore.
 */
export async function initHealth(boss: PgBoss) {
  await boss.getDb().executeSql(`create table if not exists public.health (key text primary key, at timestamptz not null, ok boolean not null, detail text)`, []);
}

export async function beat(boss: PgBoss, key: string, ok: boolean, detail?: string) {
  await boss
    .getDb()
    .executeSql(`insert into public.health (key, at, ok, detail) values ($1, now(), $2, $3) on conflict (key) do update set at = now(), ok = $2, detail = $3`, [key, ok, detail?.slice(0, 300) ?? null])
    .catch((e: Error) => warn("health beat failed", { err: e.message }));
}
