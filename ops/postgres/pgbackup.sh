#!/usr/bin/env bash
# Runs next to the database (same image, same data volume, mounted read-only):
#   every 5 min  report whether changes are reaching R2
#   nightly      full copy to R2, keeping 7 (= restore to any moment in the last week)
#   weekly       restore the latest copy into a scratch Postgres, replay changes, compare row counts
# Results go to the health table, so /api/health and the uptime check notice a failure.
# Manual: `docker compose exec pgbackup pgbackup.sh backup|restore-test`
set -uo pipefail
export PGHOST="${PGHOST:-db}" PGUSER="${PGUSER:-jobradar}" PGDATABASE="${PGDATABASE:-jobradar}"
SCRATCH=/tmp/restore

q() { psql -XAtq -v ON_ERROR_STOP=1 "$@"; }
beat() { # key ok detail
  q -d queue -v k="$1" -v o="$2" -v d="${3:0:300}" <<<"insert into public.health (key, at, ok, detail) values (:'k', now(), :'o', :'d') on conflict (key) do update set at = now(), ok = excluded.ok, detail = excluded.detail;" || echo "beat $1 failed"
}
hours_since() { q -d queue -v k="$1" <<<"select coalesce((select extract(epoch from now() - at) / 3600 from public.health where key = :'k' and ok), 99999)::int;"; }

archive_status() {
  local s
  # Healthy: the last attempt succeeded and nothing has been waiting for more than 20 minutes.
  s=$(q <<<"select case when last_archived_time is null then 'nothing archived yet'
    when last_failed_time > last_archived_time then 'archiving is failing since ' || last_failed_time
    when last_archived_time < now() - interval '20 minutes' then 'last change shipped ' || last_archived_time
    else 'ok' end from pg_stat_archiver;") || s="cannot reach the database"
  [ "$s" = ok ] && beat wal t "" || beat wal f "$s"
}

backup() {
  if wal-g backup-push "$PGDATA" && wal-g delete retain FULL 7 --confirm; then beat backup t ""; echo "full backup ok"; else beat backup f "wal-g backup-push failed"; return 1; fi
}

restore_test() {
  local counts="select (select count(*) from jobs) || ' ' || (select count(*) from companies) || ' ' || (select count(*) from profiles)" live got ok=0
  rm -rf "$SCRATCH" && mkdir -m 700 "$SCRATCH"
  live=$(q <<<"$counts")
  if wal-g backup-fetch "$SCRATCH" LATEST; then
    touch "$SCRATCH/recovery.signal"
    if pg_ctl -D "$SCRATCH" -w -t 900 -l /tmp/restore.log -o "-p 5499 -k /tmp -c listen_addresses='' -c shared_buffers=32MB -c hot_standby=off -c archive_mode=off -c restore_command='wal-g wal-fetch %f %p'" start; then
      # The server accepts connections only once every archived change has been replayed.
      for _ in $(seq 1 180); do PGHOST=/tmp q -p 5499 <<<"select 1" >/dev/null 2>&1 && break; sleep 5; done
      got=$(PGHOST=/tmp q -p 5499 <<<"$counts")
      # Within 10% of live on every table (live keeps changing while we restore).
      ok=$(awk -v a="$live" -v b="$got" 'BEGIN { n = split(a, x, " "); m = split(b, y, " "); r = (n == 3 && m == 3); for (i = 1; i <= 3; i++) if (y[i] + 0 < x[i] * 0.9) r = 0; print r }')
    fi
    pg_ctl -D "$SCRATCH" -m fast -w stop >/dev/null 2>&1
  fi
  rm -rf "$SCRATCH"
  echo "restore test: live [$live] restored [${got:-none}] ok=$ok"
  if [ "$ok" = 1 ]; then beat restore t "jobs companies profiles: $got"; else beat restore f "live [$live] restored [${got:-none}]"; tail -20 /tmp/restore.log 2>/dev/null; return 1; fi
}

case "${1:-loop}" in
  backup) backup ;;
  restore-test) restore_test ;;
  loop)
    until q -d queue <<<"create table if not exists public.health (key text primary key, at timestamptz not null, ok boolean not null, detail text)"; do sleep 5; done
    while true; do
      archive_status
      since=$(hours_since backup); hour=$(TZ=Asia/Kolkata date +%-H)
      if [ "${since:-0}" -ge 26 ] || { [ "$hour" = 3 ] && [ "${since:-0}" -ge 20 ]; }; then backup; fi
      if [ "$(hours_since restore)" -ge 168 ] && [ "$(hours_since backup)" -lt 48 ]; then restore_test; fi
      sleep 300
    done ;;
esac
