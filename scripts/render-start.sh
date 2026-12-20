#!/bin/sh
# Single-instance start for Render's free plan (no separate worker service there):
# migrations, then the background worker and the web app in one container.
set -e
npx tsx scripts/migrate.ts
npx tsx src/worker/index.ts &
exec npx next start -H 0.0.0.0 -p "${PORT:-3000}"
