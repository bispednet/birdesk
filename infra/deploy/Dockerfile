# syntax=docker/dockerfile:1
# Multi-stage image for birdesk-server (embedded portal + smartassist + relay/rendezvous + identity API).

FROM node:22-alpine AS web
WORKDIR /web
COPY smartassist/portal/package.json smartassist/portal/package-lock.json ./
RUN npm ci --ignore-scripts
COPY smartassist/portal/ ./
RUN npm run build

FROM rust:1.100.1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libssl-dev clang libsodium-dev make g++ && \
    rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY smartassist/ smartassist/
COPY infra/ infra/
COPY --from=web /web/dist smartassist/portal/dist
ENV DATABASE_URL=sqlite:///src/infra/relay-engine/db_v2.sqlite3
RUN cargo build --release -p birdesk-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl libsodium23 && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -g 10001 birdesk && \
    useradd -u 10001 -g birdesk -M -s /usr/sbin/nologin birdesk && \
    mkdir -p /data && chown birdesk:birdesk /data
COPY --from=build /src/target/release/birdesk-server /usr/local/bin/birdesk-server
USER 10001:10001
WORKDIR /data
EXPOSE 8090 21115 21116 21116/udp 21117
ENV BIRDESK_DATA_DIR=/data
ENTRYPOINT ["/usr/local/bin/birdesk-server"]
