ARG NODE_BASE=node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c
FROM ${NODE_BASE} AS manifests
WORKDIR /app
COPY package*.json ./
COPY apps/api-gateway/package.json apps/api-gateway/
COPY apps/workforce-service/package.json apps/workforce-service/
COPY apps/attendance-service/package.json apps/attendance-service/
COPY apps/web/package.json apps/web/
ENV ONNXRUNTIME_NODE_INSTALL=skip

FROM manifests AS build
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY apps apps
ARG APP
RUN npm run build -w apps/${APP}

FROM manifests AS dependencies
ARG APP
RUN --mount=type=cache,target=/root/.npm npm ci --workspace=apps/${APP} --omit=dev --no-audit --no-fund

FROM ${NODE_BASE} AS service
ARG APP
ENV NODE_ENV=production
COPY --from=dependencies /app /app
COPY --from=build /app/apps/${APP}/dist /app/apps/${APP}/dist
WORKDIR /app/apps/${APP}
USER node
CMD ["node", "dist/main.js"]

FROM service AS attendance
COPY apps/attendance-service/models models

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
COPY infrastructure/stack/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
