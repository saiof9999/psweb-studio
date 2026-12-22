# PSWeb production container: Bun app + real PowerShell 7 on one exposed port.
# Preview mode is the single-port opaque sandbox; workspace lives in /data/workspace.
FROM oven/bun:1.3-debian AS bun-base

FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
COPY --from=bun-base /usr/local/bin/bun /usr/local/bin/bun

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl tar gzip libicu74 libssl3t64 zlib1g libstdc++6 libgcc-s1 \
      python3 gcc g++ perl git \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 --shell /bin/bash psweb \
 && mkdir -p /app /data/workspace \
 && chown -R psweb:psweb /app /data

WORKDIR /app
COPY --chown=psweb:psweb package.json bun.lock ./
COPY --chown=psweb:psweb scripts ./scripts
COPY --chown=psweb:psweb tsconfig.json README.md ./

USER psweb
# Downloads PowerShell 7.7.1 into /app/tools/pwsh, where PSWeb finds it.
RUN bash scripts/install-pwsh.sh

COPY --chown=psweb:psweb src ./src
COPY --chown=psweb:psweb public ./public

ENV HOST=0.0.0.0 \
    PORT=3000 \
    PREVIEW_MODE=sandbox \
    PSWEB_WORKSPACE=/data/workspace

EXPOSE 3000
VOLUME ["/data/workspace"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

# PSWEB_ACCESS_KEY is required at runtime because HOST is 0.0.0.0.
# Example: docker run -p 3000:3000 -e PSWEB_ACCESS_KEY=... psweb
CMD ["bun", "src/server.ts"]
