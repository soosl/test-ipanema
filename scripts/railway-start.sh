#!/bin/sh
set -eu

# Never create the booking database on the ephemeral container filesystem.
: "${RAILWAY_VOLUME_MOUNT_PATH:?Attach a Railway volume at /app/data before starting}"
# Check storage and run migrations before accepting traffic. Node 26 loads TypeScript directly.
node --input-type=module -e 'import { getDb } from "./server/db.ts"; getDb().close()'
exec node node_modules/next/dist/bin/next start -H 0.0.0.0
