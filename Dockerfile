# syntax=docker/dockerfile:1

# --- Build the React SPA into PocketBase's pb_public ---
FROM node:22-alpine AS frontend

WORKDIR /src/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
# Override Vite outDir so we don't depend on a sibling backend/ path in the image.
RUN npx tsc -b && npx vite build --outDir=/pb_public --emptyOutDir

# --- PocketBase runtime (API + SPA + migrations + hooks) ---
FROM alpine:3.21

ARG PB_VERSION=0.39.10
ARG TARGETARCH

# su-exec lets the entrypoint fix data ownership as root, then run as `pocketbase`.
RUN apk add --no-cache ca-certificates su-exec \
  && addgroup -S -g 1000 pocketbase \
  && adduser -S -D -H -u 1000 -G pocketbase -h /pb pocketbase

ADD "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip" /tmp/pb.zip
ADD "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/checksums.txt" /tmp/checksums.txt
RUN cd /tmp \
  && expected="$(grep " pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip$" checksums.txt | cut -d' ' -f1)" \
  && [ -n "$expected" ] \
  && echo "${expected}  pb.zip" | sha256sum -c - \
  && mkdir -p /pb/pb_data \
  && unzip -q pb.zip pocketbase -d /pb/ \
  && chmod +x /pb/pocketbase \
  && rm pb.zip checksums.txt \
  && chown pocketbase:pocketbase /pb/pb_data

COPY backend/pb_hooks /pb/pb_hooks
COPY backend/pb_migrations /pb/pb_migrations
COPY --from=frontend /pb_public /pb/pb_public
COPY --chmod=755 docker-entrypoint.sh /pb/docker-entrypoint.sh

WORKDIR /pb
EXPOSE 8090
VOLUME ["/pb/pb_data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8090/api/health || exit 1

ENTRYPOINT ["/pb/docker-entrypoint.sh"]
