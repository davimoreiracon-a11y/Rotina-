#!/usr/bin/env bash
# Compila as duas variantes (demonstração e com servidor SIMULADO), sobe servidores e roda os testes de interface.
set -euo pipefail
cd "$(dirname "$0")/.."
TMP="$(mktemp -d)"
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$TMP"; }
trap cleanup EXIT
npx vite build --outDir "$TMP/demo" --emptyOutDir >/dev/null
VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=test-anon npx vite build --outDir "$TMP/live" --emptyOutDir >/dev/null
node e2e/mock-supabase.cjs >/dev/null & pids+=($!)
./node_modules/.bin/vite preview --outDir "$TMP/demo" --port 4173 --strictPort >/dev/null & pids+=($!)
./node_modules/.bin/vite preview --outDir "$TMP/live" --port 4174 --strictPort >/dev/null & pids+=($!)
sleep 3
node e2e/run.cjs http://localhost:4173/ http://localhost:4174/
