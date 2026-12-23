# App database + job queue on our own server: Postgres 18 + pgvector, with WAL-G shipping every change to R2.
FROM pgvector/pgvector:0.8.6-pg18-bookworm
ARG WALG_VERSION=v3.0.10
ARG WALG_SHA256=b137200f2adef0787ac5b460d0c2be56be0284811bbb42f5f8819daa82058223
ADD --chmod=755 --checksum=sha256:${WALG_SHA256} https://github.com/wal-g/wal-g/releases/download/${WALG_VERSION}/wal-g-pg-22.04-aarch64 /usr/local/bin/wal-g
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates liblzo2-2 libsodium23 && rm -rf /var/lib/apt/lists/* && wal-g --version
COPY init.sql /docker-entrypoint-initdb.d/init.sql
COPY --chmod=755 pgbackup.sh /usr/local/bin/pgbackup.sh
