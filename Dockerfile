# Stage 1: Build standalone React + VTK.js frontend
FROM node:20-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY frontend/ ./
# Empty base URLs make the SPA call the same origin served by xcore-server
ARG VITE_PUBLIC_MEDIA_BASE_URL=""
ARG BUNDLE_PUBLIC_FILMS=true
ARG VITE_ENABLE_COPILOT=true
ENV VITE_API_BASE_URL=""
ENV VITE_WS_BASE_URL=""
ENV VITE_PUBLIC_MEDIA_BASE_URL=${VITE_PUBLIC_MEDIA_BASE_URL}
ENV VITE_ENABLE_COPILOT=${VITE_ENABLE_COPILOT}
RUN npm run build \
    && if [ "${BUNDLE_PUBLIC_FILMS}" = "false" ] && [ -n "${VITE_PUBLIC_MEDIA_BASE_URL}" ]; then \
         rm -rf dist/films/*.mp4; \
       fi

# Stage 2: Build pure Rust xcore-server binary
FROM rust:1-bookworm AS backend-builder
RUN apt-get update \
    && apt-get install -y --no-install-recommends pkg-config \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY migrations/ ./migrations/
RUN cargo build --release -p xcore-server --bin xcore-server

# Stage 3: Minimal production runtime (single binary serving API + WS + Web SPA)
FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /usr/sbin/nologin xcore

WORKDIR /app
COPY --from=backend-builder /src/target/release/xcore-server /app/xcore-server
COPY --from=backend-builder /src/migrations /app/migrations
COPY --from=frontend-builder /src/frontend/dist /app/public

RUN mkdir -p /data/uploads /data/tmp && chown -R xcore:xcore /app /data

USER xcore
ENV PORT=8080 \
    STORAGE_ROOT=/data/uploads \
    TMPDIR=/data/tmp \
    VOLUME_CACHE_MAX_MB=8192 \
    FRONTEND_DIST_DIR=/app/public \
    RUST_LOG=info,xcore_server=info

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/api/v1/health/ready || exit 1

ENTRYPOINT ["/app/xcore-server"]
