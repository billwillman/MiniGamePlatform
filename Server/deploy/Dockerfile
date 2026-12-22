FROM node:22-bookworm-slim AS build
WORKDIR /srv
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY Admin/ Admin/
COPY Client/ Client/
COPY Common/ Common/
COPY Server/ Server/
RUN pnpm install --frozen-lockfile
ARG VITE_PLAYER_ORIGIN
ARG VITE_GAME_ORIGIN
RUN test -n "$VITE_PLAYER_ORIGIN" && test -n "$VITE_GAME_ORIGIN" && pnpm run build:p9
RUN pnpm --filter @mini/server deploy --legacy --prod /out

FROM node:22-bookworm-slim
WORKDIR /srv
COPY --from=build /out/node_modules Server/node_modules/
COPY --from=build /srv/Server/dist Server/dist/
COPY --from=build /srv/Client/Player/dist Client/Player/dist/
COPY --from=build /srv/Admin/dist Admin/dist/
USER node
EXPOSE 5390 5391 5392
CMD ["node","Server/dist/staging.mjs"]
