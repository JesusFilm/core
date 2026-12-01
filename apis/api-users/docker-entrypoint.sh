#!/bin/sh
set -e

if [ "${USERS_AUTHORIZATION_ENABLED:-false}" != 'true' ]; then
  pnpm exec prisma migrate deploy --config ./prisma/prisma.config.ts
fi

exec node ./main.js
