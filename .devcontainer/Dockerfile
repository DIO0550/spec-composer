FROM mcr.microsoft.com/devcontainers/javascript-node:24-bookworm
USER root
RUN apt-get update && apt-get install -y --no-install-recommends python3 jq chromium fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable && corepack prepare pnpm@10.33.0 --activate
ENV CHROME_BIN=/usr/bin/chromium
USER node
