#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL_UNPOOLED:?app database URL required}" "${R2_ACCOUNT_ID:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${R2_BUCKET:?}"
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
STAMP="$(date +%Y%m%d-%H%M)"

upload() { # file prefix — then keep the newest 14 in that folder
  aws s3 cp "/tmp/$1" "s3://${R2_BUCKET}/$2/$1" --endpoint-url "$ENDPOINT" --only-show-errors
  rm -f "/tmp/$1"
  aws s3 ls "s3://${R2_BUCKET}/$2/" --endpoint-url "$ENDPOINT" | awk '$4 ~ /\.dump$/ {print $4}' | sort | head -n -14 | while read -r old; do
    aws s3 rm "s3://${R2_BUCKET}/$2/$old" --endpoint-url "$ENDPOINT" --only-show-errors
  done
  echo "backup ok: $2/$1"
}

# Custom format, compressed. raw_payloads is short-lived debug data — skip it to keep dumps small.
pg_dump "$DATABASE_URL_UNPOOLED" --format=custom --compress=9 --no-owner --exclude-table-data=raw_payloads -f "/tmp/jobradar-$STAMP.dump"
upload "jobradar-$STAMP.dump" backups

# Sign-in accounts still live on Neon.
if [ -n "${NEON_DATABASE_URL:-}" ]; then
  pg_dump "$NEON_DATABASE_URL" --schema=neon_auth --format=custom --compress=9 --no-owner -f "/tmp/auth-$STAMP.dump"
  upload "auth-$STAMP.dump" backups-auth
fi
