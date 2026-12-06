#!/usr/bin/env bash
# Sobe um PostgreSQL 16 temporário, aplica shim + migrações e roda os testes SQL.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PG="${PG_BIN:-/usr/lib/postgresql/16/bin}"
DATA="$(mktemp -d)"
PORT="${PG_PORT:-54329}"
cleanup() { "${RUNAS[@]}" "$PG/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DATA"; }
RUNAS=()
if [ "$(id -u)" = "0" ]; then chown -R postgres "$DATA"; RUNAS=(runuser -u postgres --); fi
trap cleanup EXIT
"${RUNAS[@]}" "$PG/initdb" -D "$DATA" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PG/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp" -l "$DATA/log" start >/dev/null
PSQL=(psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X -t)
"${PSQL[@]}" -c "create database pulse"
"${PSQL[@]}" -d pulse -f "$HERE/supabase_shim.sql"
"${PSQL[@]}" -d pulse -c "create extension pgcrypto with schema extensions"
for f in "$HERE"/../migrations/*.sql; do echo "→ migração $(basename "$f")"; "${PSQL[@]}" -d pulse -f "$f"; done
export PULSE_FIXTURE="$DATA/fixture.json"
python3 "$HERE/../../helper/tests/make_fixture_batch.py" > "$PULSE_FIXTURE"
for f in "$HERE"/test_*.sql; do echo "→ teste $(basename "$f")"; "${PSQL[@]}" -d pulse -f "$f"; done
echo "Todos os testes SQL passaram."
