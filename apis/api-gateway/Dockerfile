# when updating router version you'll need to:
# - update Dockerfile image version (ghcr.io/graphql-hive/hive-gateway:X.X.X)
# - update package.json ("@graphql-hive/gateway": "^X.X.X")
# - inform all developers to run npm i
# Keep Hive's CLI and entrypoint, replacing only its embedded Node 24 runtime.
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS patched-node
FROM patched-node AS gateway-config
WORKDIR /gateway-build
COPY ./tsconfig.base.json tsconfig.base.json
COPY ./apis/api-gateway/gateway.prod.config.ts apis/api-gateway/gateway.prod.config.ts
COPY ./apis/api-gateway/src apis/api-gateway/src
COPY ./libs/yoga/src/mcp libs/yoga/src/mcp
COPY ./libs/yoga/src/phoneCountries.ts libs/yoga/src/phoneCountries.ts
COPY ./libs/shared/ui/src/libs/fontFamilies libs/shared/ui/src/libs/fontFamilies
RUN npx --yes --package=esbuild@0.19.12 esbuild apis/api-gateway/gateway.prod.config.ts \
    --bundle --platform=node --format=esm --tsconfig=tsconfig.base.json \
    --external:@graphql-hive/gateway --external:pino --external:zod \
    --outfile=gateway.config.mjs

FROM ghcr.io/graphql-hive/gateway:1.16.5@sha256:d72db15833f2b40719ad191cbb13ad301b1c4235244a0853e721002432f09e81
COPY --from=patched-node /usr/local/bin/node /usr/local/bin/node
ENV NODE_VERSION=24.22.3
RUN node -e "require('node:assert/strict').equal(process.versions.node, '24.22.3')"
ARG SERVICE_VERSION=0.0.1
ENV OTEL_RESOURCE_ATTRIBUTES="service.version=$SERVICE_VERSION"
EXPOSE 4000
RUN npm install pino@^9.3.2 zod@^4.1.12
COPY --from=gateway-config /gateway-build/gateway.config.mjs gateway.config.mjs
RUN node -e "import('./gateway.config.mjs').then(({ gatewayConfig }) => require('node:assert/strict').ok(gatewayConfig))"
CMD ["supergraph"]
