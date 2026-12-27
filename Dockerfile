# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS ui
WORKDIR /ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY ui/ ./
RUN npm run build

FROM python:3.11-slim-bookworm@sha256:239247b4474bd06f64928957080b8b3f0e6b889288c1d1c9cbe77ad489628254 AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONUTF8=1 \
    DB_TYPE=sqlite SQLITE_PATH=/data/aide.sqlite AIDE_STATIC_DIR=/app/static \
    AIDE_ENABLE_AGENTS=false AIDE_PARSER_MODE=local PYTHON_DOTENV_DISABLED=1
WORKDIR /app
COPY backend/requirements-core.lock ./
RUN python -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r requirements-core.lock \
    && python -m pip check \
    && groupadd --gid 10001 aide && useradd --uid 10001 --gid aide --no-create-home --home-dir /app aide \
    && install -d -m 0700 -o aide -g aide /data
COPY backend/accounts.py backend/backup.py backend/main.py ./
COPY backend/api/ ./api/
COPY backend/core/ ./core/
COPY backend/service/ ./service/
COPY backend/medical_parser/ ./medical_parser/
COPY --from=ui /ui/dist/ /app/static/
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --start-period=12s --interval=20s --timeout=4s --retries=3 \
  CMD ["python","-c","from urllib.request import urlopen; urlopen('http://127.0.0.1:8000/api/health', timeout=2).close()"]
CMD ["python","-m","uvicorn","main:app","--host","0.0.0.0","--port","8000","--workers","1","--no-access-log","--no-proxy-headers"]

# Only this explicit build target contains the hosted chat stack.
FROM runtime AS gateway
USER root
COPY backend/requirements-gateway.lock ./
RUN python -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r requirements-gateway.lock \
    && python -m pip check
COPY backend/agent/ ./agent/
COPY backend/mcp-serve/ ./mcp-serve/
COPY backend/remote_api/ ./remote_api/
COPY backend/medical/ ./medical/
COPY deploy/gateway_entry.py ./
ENV HOME=/tmp XDG_CACHE_HOME=/tmp/cache
USER 10001:10001
CMD ["python","gateway_entry.py"]

# Keep the core image as the default docker build output.
FROM runtime AS app
