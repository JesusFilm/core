# Users database migrations, applied by CI as a one-off ECS task
# (.github/workflows/users-migrate-worker.yml). Prisma and the migrations
# only; no app code. Build with this folder as the context.
FROM node:24.22.3-alpine3.23@sha256:3946fb783fdce8a2812136ea694bc95c698c4f4096f3fd18568dc27a8ac389dc

# Pinned by the workflow from the root importer in pnpm-lock.yaml, so the
# image runs the Prisma the services run.
ARG PRISMA_VERSION
ARG DOTENV_VERSION

RUN apk upgrade --no-cache --available

WORKDIR /app

RUN test -n "$PRISMA_VERSION" && test -n "$DOTENV_VERSION" && \
    npm install --omit=dev --no-audit --no-fund --save-exact \
      "prisma@$PRISMA_VERSION" "dotenv@$DOTENV_VERSION" && \
    npm cache clean --force

# Fetch the native migration engine during the build, before offline startup.
RUN ./node_modules/.bin/prisma --version

COPY db ./db
COPY prisma.config.ts ./prisma.config.ts

USER node

# `migrate deploy` by default; a dry run overrides the command with
# `migrate status --config ./prisma.config.ts`.
ENTRYPOINT ["./node_modules/.bin/prisma"]
CMD ["migrate", "deploy", "--config", "./prisma.config.ts"]
