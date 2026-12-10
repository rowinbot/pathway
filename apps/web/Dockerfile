# syntax=docker/dockerfile:1

ARG NODE_VERSION=24-slim
FROM node:${NODE_VERSION} AS base

WORKDIR /app/apps/web
ENV NODE_ENV=production

FROM base AS build

RUN corepack enable && corepack prepare pnpm@9.1.4 --activate

COPY --link ./package.json /app/package.json
COPY --link ./pnpm-lock.yaml /app/pnpm-lock.yaml
COPY --link ./pnpm-workspace.yaml /app/pnpm-workspace.yaml
COPY --link ./packages/game-logic/package.json /app/packages/game-logic/package.json
COPY --link ./packages/tsconfig/package.json /app/packages/tsconfig/package.json
COPY --link ./apps/web/package.json /app/apps/web/package.json

RUN pnpm install --frozen-lockfile --prod=false

COPY --link ./apps/web /app/apps/web
COPY --link ./packages/game-logic /app/packages/game-logic
COPY --link ./packages/tsconfig /app/packages/tsconfig

ARG PUBLIC_SERVER_API_URL=https://pathway-api.rowinbot.com
ARG PUBLIC_SERVER_SOCKET_URL=wss://pathway-api.rowinbot.com
ENV PUBLIC_SERVER_API_URL=${PUBLIC_SERVER_API_URL}
ENV PUBLIC_SERVER_SOCKET_URL=${PUBLIC_SERVER_SOCKET_URL}

RUN pnpm build
RUN pnpm prune --prod

FROM base AS runtime

COPY --from=build --chown=node:node /app /app

ARG PUBLIC_SERVER_API_URL=https://pathway-api.rowinbot.com
ARG PUBLIC_SERVER_SOCKET_URL=wss://pathway-api.rowinbot.com
ENV PUBLIC_SERVER_API_URL=${PUBLIC_SERVER_API_URL}
ENV PUBLIC_SERVER_SOCKET_URL=${PUBLIC_SERVER_SOCKET_URL}
ENV WEB_BIND_HOST=0.0.0.0
ENV WEB_PORT=8080
ENV TRUST_PROXY=1

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.WEB_PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
