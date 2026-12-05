# EdgePress — self-host anywhere with Docker.
# Uses the filesystem storage adapter (data persisted to a mounted volume),
# so no Cloudflare/KV/R2 is required. For the $0 edge deploy use Cloudflare
# Workers instead (see the Deploy-to-Cloudflare button in the README).
#
# Build from the REPO ROOT (the app consumes packages/core + packages/ai as
# source from ../../packages):   docker build -f apps/web/Dockerfile .

# ---- build ----
FROM node:22-slim AS build
WORKDIR /repo/apps/web
COPY apps/web/package.json apps/web/package-lock.json* ./
RUN npm ci
COPY packages /repo/packages
COPY apps/web .
ENV NEXT_TELEMETRY_DISABLED=1
RUN ADMIN_SECRET=build-only-placeholder-not-a-runtime-secret-12345 npm run build
RUN npm prune --omit=dev

# ---- run ----
FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    EDGEPRESS_STORAGE=fs \
    EDGEPRESS_MEDIA=fs \
    DATA_DIR=/data \
    PORT=3000
COPY --from=build /repo/apps/web/node_modules ./node_modules
COPY --from=build /repo/apps/web/.next ./.next
COPY --from=build /repo/apps/web/public ./public
COPY --from=build /repo/apps/web/package.json ./package.json
COPY --from=build /repo/apps/web/next.config.ts ./next.config.ts
COPY --from=build /repo/apps/web/src/lib/image-loader.ts ./src/lib/image-loader.ts
# All CMS documents + uploaded media live here — mount a volume to persist them.
RUN mkdir -p /data /app/.next/cache && chown -R node:node /data /app/.next
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/setup').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "node_modules/next/dist/bin/next", "start"]
