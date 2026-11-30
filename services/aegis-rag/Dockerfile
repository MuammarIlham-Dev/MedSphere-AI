FROM rust:1.82-bookworm AS builder

RUN apt-get update && apt-get install -y --no-install-recommends g++ gcc make && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY engines ./engines
COPY server ./server
COPY web ./web

WORKDIR /app/server/rust_agent
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/server/rust_agent/target/release/aegis-rag-server /usr/local/bin/aegis-rag-server
COPY --from=builder /app/web /app/web

ENV PORT=8080
ENV AEGIS_BIND_HOST=0.0.0.0
ENV AEGIS_EMBED_DIM=768
ENV AEGIS_INDEX_PATH=/data/aegis_index.bin
EXPOSE 8080

CMD ["aegis-rag-server"]
