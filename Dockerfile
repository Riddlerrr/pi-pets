FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
RUN apt-get update && apt-get -y upgrade && apt-get install -y --no-install-recommends git ripgrep && rm -rf /var/lib/apt/lists/*
ARG NPM_VERSION=12.2.3
RUN npm install --global npm@${NPM_VERSION} --ignore-scripts --no-audit --no-fund
WORKDIR /app
COPY --chmod=0644 package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY runtime/ ./runtime/
RUN chmod -R u=rwX,go=rX ./runtime
USER node
CMD ["node", "/app/runtime/main.ts"]
