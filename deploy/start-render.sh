#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?Set the dedicated PostgreSQL connection string}"
: "${ACCOUNT_PASSWORDS:?Set private, distinct passwords for assigned accounts}"

node api/server.mjs &
api_pid=$!
node node_modules/next/dist/bin/next start --hostname 0.0.0.0 &
web_pid=$!
stop_services() {
  trap - EXIT INT TERM
  kill "$api_pid" "$web_pid" 2>/dev/null || true
  wait || true
}
trap stop_services EXIT
trap 'exit 0' INT TERM
wait -n "$api_pid" "$web_pid"
