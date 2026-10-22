# UI-only preview image. The application's data layer is Cloudflare D1 + KV, so a
# plain Node container has no DB/CACHE binding and API routes return
# 503 DATABASE_NOT_CONFIGURED. Production runs on Cloudflare Workers (see
# docs/DEPLOYMENT.md); this image is kept for local UI inspection only.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci
FROM deps AS builder
COPY . .
RUN npm run build:next
FROM node:22-alpine AS runner
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 DEMO_MODE=false
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=builder --chown=app:app /app/.next ./.next
COPY --from=builder --chown=app:app /app/public ./public
COPY --from=builder --chown=app:app /app/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/package.json ./package.json
COPY --from=builder --chown=app:app /app/next.config.ts ./next.config.ts
USER app
EXPOSE 3000
CMD ["npm","run","start"]
