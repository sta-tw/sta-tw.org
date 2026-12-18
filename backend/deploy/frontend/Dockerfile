# Build context is the monorepo root (see ../docker-compose.yml).
# FRONTEND_DIR picks the app: frontend (sta-tw.org, 特.tw 一般版) or
# dev_frontend (特.tw 開發版).
FROM node:20-alpine AS builder
ARG FRONTEND_DIR=frontend
WORKDIR /app
RUN corepack enable
COPY ${FRONTEND_DIR}/package.json ${FRONTEND_DIR}/pnpm-lock.yaml ${FRONTEND_DIR}/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY ${FRONTEND_DIR}/ .
ARG NEXT_PUBLIC_API_BASE_URL=
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_STA_PREVIEW_MODE=false
ENV NEXT_PUBLIC_STA_PREVIEW_MODE=$NEXT_PUBLIC_STA_PREVIEW_MODE
RUN pnpm build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000
ARG STA_FRONTEND_SOURCE_SHA256=unversioned
LABEL com.sta.frontend.source-sha256=$STA_FRONTEND_SOURCE_SHA256
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
USER node
CMD ["node", "server.js"]
