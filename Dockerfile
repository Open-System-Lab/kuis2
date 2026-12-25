# kuis2 (fork of LearnHarness, AGPL-3.0) — kuis2.fitrafep.com.
# Same build shape as the ll deploy: Node 26 + standalone output.
FROM node:26-bookworm-slim AS build
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    NODE_OPTIONS=--max-old-space-size=3072 \
    NEXT_TELEMETRY_DISABLED=1 \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . ./
# AGPL-3.0 source offer for /source: git archive HEAD (needs .git in context).
RUN apt-get update && apt-get install -y --no-install-recommends git \
 && git config --global --add safe.directory /app \
 && sh scripts/build-source-tarball.sh /app/source.tar.gz
RUN npm run plugins:setup && npm run build && node scripts/build-server.mjs

FROM node:26-bookworm-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates stockfish \
 && ln -sf /usr/games/stockfish /usr/local/bin/stockfish \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    LH_DATA_DIR=/data \
    CHROME_PATH=/usr/bin/chromium \
    HOSTNAME=127.0.0.1 \
    PORT=3005 \
    KUIS2_WS_PORT=3006 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/source.tar.gz ./source.tar.gz
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 3005 3006
CMD ["node", "server.js"]
