# Build context is the monorepo root (see ../docker-compose.yml).
#
# Caddy reverse-proxies the Go API and the standalone Next.js frontend image.
# The frontend is built by the separate frontend service; see
# ../frontend/Dockerfile and the service definitions in docker-compose.yml.
FROM caddy:2-alpine
COPY backend/deploy/caddy/Caddyfile /etc/caddy/Caddyfile
