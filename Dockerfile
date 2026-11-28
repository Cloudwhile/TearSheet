# Stage 1: Build LXGW WenKai font slices + Web frontend bundle
FROM --platform=$BUILDPLATFORM node:22-trixie-slim AS web-builder
WORKDIR /build/web
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@10.18.1
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm run build:fonts && pnpm run build

# Stage 2: Cross-compile static Go server binary
FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /build/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/tearsheetd ./cmd/tearsheetd

# Stage 3: Minimal non-root runtime
FROM alpine:3.21
LABEL org.opencontainers.image.title="TearSheet Relay" \
      org.opencontainers.image.description="TearSheet (落纸) ephemeral text & image relay server with exact-deadline destruction" \
      org.opencontainers.image.source="https://github.com/Cloudwhile/TearSheet" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 tearsheet
WORKDIR /app
COPY --from=go-builder /out/tearsheetd /app/tearsheetd
COPY --from=web-builder /build/web/dist /app/static
RUN mkdir -p /app/data/uploads && chown -R tearsheet:tearsheet /app

USER tearsheet
ENV PORT_ADDR=":8787" \
    DATA_DIR="/app/data" \
    STATIC_DIR="/app/static"
EXPOSE 8787
ENTRYPOINT ["/app/tearsheetd"]
