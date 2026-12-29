# syntax=docker/dockerfile:1.7
# Multi-stage & multi-architecture (linux/amd64, linux/arm64) build for IronDock

# ==============================================================================
# Stage 1: Build Frontend SPA (React + TypeScript + Vite)
# ==============================================================================
FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package.json ./
RUN npm install --no-audit --no-fund

COPY frontend/ ./
RUN npm run build

# ==============================================================================
# Stage 2: Build Python wheels (including libvirt-python native bindings)
# ==============================================================================
FROM python:3.12-slim-bookworm AS backend-builder
WORKDIR /build/backend

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    pkg-config \
    libvirt-dev \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./
RUN pip wheel --no-cache-dir --wheel-dir /wheels -r requirements.txt

# ==============================================================================
# Stage 3: Minimal Production Runtime
# ==============================================================================
FROM python:3.12-slim-bookworm AS runtime

LABEL org.opencontainers.image.title="IronDock" \
      org.opencontainers.image.description="Unified OpenShift-inspired Linux Host, KVM/libvirt & Docker Admin Console" \
      org.opencontainers.image.version="1.0.0"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STATIC_DIR=/app/static \
    HOST=0.0.0.0 \
    PORT=8000

RUN apt-get update && apt-get install -y --no-install-recommends \
    libvirt0 \
    libpam0g \
    smartmontools \
    ca-certificates \
    curl \
    && mkdir -p /data /mnt/irondock-tmpfs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=backend-builder /wheels /wheels
RUN pip install --no-cache-dir /wheels/* && rm -rf /wheels

COPY backend/app /app/app
COPY Theme /app/Theme
COPY --from=frontend-builder /build/frontend/dist /app/static

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD sh -c 'curl -fsS http://127.0.0.1:${PORT:-8000}/api/v1/health || exit 1'

# Note: En production sur hôte Linux, l'accès à /var/run/docker.sock,
# /var/run/libvirt/libvirt-sock et aux ioctl SMART (CAP_SYS_RAWIO)
# dépend des GID hôtes configurés dans docker-compose.yml.
CMD ["sh", "-c", "exec uvicorn app.main:app --host ${HOST:-0.0.0.0} --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips \"${FORWARDED_ALLOW_IPS:-127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1}\""]
