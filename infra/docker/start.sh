#!/bin/sh
# Starts the API (ROLE=api, the default) or the merchant dashboard (ROLE=dashboard).
# The API first brings the database up to date and, when PRACTICE_SITE is set, makes sure the
# practice store exists (keys are printed in the log the first time only). Unless RUN_WORKER=false,
# the background worker (daily metal prices, billing fees and made-to-order work, cart cleanup,
# the diamond feed when configured) runs beside it in the same container.
set -e
cd /app
if [ "${ROLE:-api}" = "dashboard" ]; then
  exec pnpm --filter @jewelry/dashboard exec next start -p "${PORT:-3100}"
fi
pnpm --filter @jewelry/db migrate:deploy
if [ -n "$PRACTICE_SITE" ]; then
  # A practice store that cannot be set up (the reason is in the log) never stops the server.
  pnpm --filter @jewelry/api -s practice --ensure || echo "[practice] not set up; the server starts without it"
fi
if [ "${RUN_WORKER:-true}" != "false" ]; then
  pnpm --filter @jewelry/worker -s start &
fi
exec pnpm --filter @jewelry/api -s start
