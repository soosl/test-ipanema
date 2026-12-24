#!/bin/sh
set -eu

# Never create the booking database on the ephemeral container filesystem.
: "${RAILWAY_VOLUME_MOUNT_PATH:?Attach a Railway volume at /app/data before starting}"
export DB_PATH="$RAILWAY_VOLUME_MOUNT_PATH/booking.sqlite"
exec node node_modules/next/dist/bin/next start -H 0.0.0.0
