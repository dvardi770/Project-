#!/bin/sh
# Starts the API (ROLE=api, the default) or the merchant dashboard (ROLE=dashboard), which first notes
# its public address in the database for the website's Merchant link.
# The API first brings the database up to date, then starts at once. Beside it, when PRACTICE_SITE is
# set, the practice store is made sure of (keys are printed in the log the first time only), or, on a
# server with real stores, the showcase store when SITE_STORE is set with SITE_DEMO=true; and then,
# unless RUN_WORKER=false, the background worker (daily metal prices, billing fees and made-to-order
# work, cart cleanup, the diamond feed when configured) runs in the same container.
#
# The practice (or showcase) store weighs its 273 rings with the 3D engine when their designs changed since the
# last weighing (otherwise its start-up takes seconds): about ten minutes on a small server (a tenth of
# a processor), longer than a host such as Render waits for a new server to answer. So the API does not wait for it, and the worker starts after it, so the two never weigh and
# work at the same time on little memory.
set -e
cd /app
if [ "${ROLE:-api}" = "dashboard" ]; then
  # Tells the store's website where the dashboard is (its Merchant link); never stops the dashboard.
  pnpm --filter @jewelry/dashboard -s note-address || true
  exec pnpm --filter @jewelry/dashboard exec next start -p "${PORT:-3100}"
fi
pnpm --filter @jewelry/db migrate:deploy
(
  if [ -n "$PRACTICE_SITE" ]; then
    # A practice store that cannot be set up (the reason is in the log) never stops the server.
    pnpm --filter @jewelry/api -s practice --ensure || echo "[practice] not set up; the server runs without it"
  elif [ -n "$SITE_STORE" ] && [ "$SITE_DEMO" = "true" ]; then
    pnpm --filter @jewelry/api -s practice --showcase || echo "[showcase] not set up; the server runs without it"
  fi
  if [ "${RUN_WORKER:-true}" != "false" ]; then
    exec pnpm --filter @jewelry/worker -s start
  fi
) &
exec pnpm --filter @jewelry/api -s start
