# Build all four sites, the migration bundle and the independent worker.
FROM node:22-bookworm-slim AS deps
WORKDIR /srv
RUN npm install --global pnpm@10.32.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY Admin/package.json Admin/
COPY Client/Creator/package.json Client/Creator/
COPY Client/Player/package.json Client/Player/
COPY Client/Samples/canvas-2d/package.json Client/Samples/canvas-2d/
COPY Client/Samples/pulse/package.json Client/Samples/pulse/
COPY Client/Samples/rhythm/package.json Client/Samples/rhythm/
COPY Client/Samples/webgl/package.json Client/Samples/webgl/
COPY Common/Contracts/package.json Common/Contracts/
COPY Common/GameSdk/package.json Common/GameSdk/
COPY Common/WebShared/package.json Common/WebShared/
COPY Server/package.json Server/
COPY Server/deploy/worker/package.json Server/deploy/worker/
RUN pnpm install --frozen-lockfile

FROM deps AS production-deps
RUN pnpm --filter @mini/server deploy --legacy --prod --offline /out/api \
 && pnpm --filter @mini/optimizer deploy --legacy --prod --offline /out/worker

FROM deps AS build
COPY Admin/ Admin/
COPY Client/ Client/
COPY Common/ Common/
COPY Server/src/ Server/src/
COPY Server/db/ Server/db/
COPY Server/deploy/*.mjs Server/deploy/*.d.mts Server/deploy/
ARG APP_ENV=production
ARG STAGING_IP
ARG VITE_PLAYER_ORIGIN
ARG VITE_GAME_ORIGIN
RUN (test "$APP_ENV" = production || test "$APP_ENV" = staging) && pnpm run build:p50

# Keep the browser version in sync with Server/deploy/worker/package.json.
FROM mcr.microsoft.com/playwright:v1.58.2-noble AS optimizer
WORKDIR /srv
ENV NODE_ENV=production
ARG APP_ENV
ARG STAGING_IP
ARG VITE_PLAYER_ORIGIN
ARG VITE_GAME_ORIGIN
LABEL io.flipplay.target="${APP_ENV}|${STAGING_IP}|${VITE_PLAYER_ORIGIN}|${VITE_GAME_ORIGIN}"
COPY --from=production-deps /out/worker/node_modules ./node_modules
COPY --from=build /srv/Server/dist-p50/optimizer.mjs Server/dist-p50/
COPY --from=build /srv/Server/deploy/environment.mjs /srv/Server/deploy/optimization.mjs /srv/Server/deploy/engine-package.mjs /srv/Server/deploy/trials.mjs /srv/Server/deploy/health.mjs Server/deploy/
COPY --from=build /srv/Server/src/modules/publishing/trial-quality.mjs Server/src/modules/publishing/
COPY --from=build /srv/Common/Tools/engine-parts.mjs Common/Tools/
RUN install -d -o 1000 -g 1000 -m 2770 /srv/state
USER pwuser
HEALTHCHECK --interval=20s --timeout=6s --start-period=45s --retries=3 CMD ["node","Server/deploy/health.mjs","optimizer"]
CMD ["node","Server/deploy/optimization.mjs","--service"]

FROM node:22-bookworm-slim AS app
WORKDIR /srv
ENV NODE_ENV=production
ARG APP_ENV
ARG STAGING_IP
ARG VITE_PLAYER_ORIGIN
ARG VITE_GAME_ORIGIN
LABEL io.flipplay.target="${APP_ENV}|${STAGING_IP}|${VITE_PLAYER_ORIGIN}|${VITE_GAME_ORIGIN}"
COPY --from=production-deps /out/api/node_modules Server/node_modules/
COPY --from=build /srv/Server/dist-p50 Server/dist-p50/
COPY --from=build /srv/Server/deploy/environment.mjs /srv/Server/deploy/health.mjs /srv/Server/deploy/realtime.mjs /srv/Server/deploy/room-service.mjs Server/deploy/
RUN install -d -o 1000 -g 1000 -m 2770 /srv/state && install -d -o node -g node -m 0700 /srv/mail
USER node

FROM app AS realtime
EXPOSE 5394
HEALTHCHECK --interval=15s --timeout=6s --start-period=20s --retries=3 CMD ["node","Server/deploy/health.mjs","realtime"]
CMD ["node","Server/deploy/room-service.mjs"]

FROM app AS api
COPY --from=build /srv/Client/Player/dist-p50 Client/Player/dist-p50/
COPY --from=build /srv/Client/Creator/dist-p50 Client/Creator/dist-p50/
COPY --from=build /srv/Admin/dist-p50 Admin/dist-p50/
EXPOSE 5390 5391 5392 5393
HEALTHCHECK --interval=15s --timeout=6s --start-period=20s --retries=3 CMD ["node","Server/deploy/health.mjs","api"]
CMD ["node","Server/dist-p50/staging.mjs"]
