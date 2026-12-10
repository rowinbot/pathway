# syntax=docker/dockerfile:1

ARG NODE_VERSION=24-slim
FROM node:${NODE_VERSION} AS base

WORKDIR /app/apps/server
ENV NODE_ENV=production

FROM base AS build

RUN corepack enable && corepack prepare pnpm@9.1.4 --activate

COPY --link ./package.json /app/package.json
COPY --link ./pnpm-lock.yaml /app/pnpm-lock.yaml
COPY --link ./pnpm-workspace.yaml /app/pnpm-workspace.yaml
COPY --link ./packages/game-logic/package.json /app/packages/game-logic/package.json
COPY --link ./packages/tsconfig/package.json /app/packages/tsconfig/package.json
COPY --link ./apps/server/package.json /app/apps/server/package.json

RUN pnpm install --frozen-lockfile --prod=false

COPY --link ./apps/server /app/apps/server
COPY --link ./packages/game-logic /app/packages/game-logic
COPY --link ./packages/tsconfig /app/packages/tsconfig

RUN pnpm build
RUN pnpm prune --prod

FROM base AS runtime

COPY --from=build --chown=node:node /app /app

ENV SERVER_HOST=0.0.0.0
ENV SERVER_PORT=8080
ENV TRUST_PROXY=1

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.SERVER_PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
