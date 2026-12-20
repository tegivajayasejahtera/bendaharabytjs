# syntax=docker/dockerfile:1.7
# Bendahara v3 — production image (SvelteKit static + Node 22 API)
FROM node:22-bookworm-slim AS deps
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY web web
# The web app aliases $domain to ../server/src/domain (shared finance domain code),
# so the server source must be present before Vite builds the static bundle.
COPY server/src server/src
ARG BASE_PATH=/bendahara-v3
ENV BASE_PATH=$BASE_PATH
RUN pnpm -C web build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /app/web/build ./web/build
COPY server/src ./server/src
RUN mkdir -p /data && chown -R node:node /data /app
USER node
ENV HOST=0.0.0.0
ENV ALLOW_REMOTE_BIND=1
ENV PORT=8099
ENV BASE_PATH=/bendahara-v3
ENV DATA_DIR=/data
ENV WEB_BUILD_DIR=/app/web/build
ENV COOKIE_SECURE=0
ENV TZ=Asia/Makassar
WORKDIR /app/server
EXPOSE 8099
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=4s --start-period=15s --retries=3 CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8099) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]