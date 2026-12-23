FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS acp
RUN apt-get update && apt-get install -y --no-install-recommends unzip
ADD --checksum=sha256:99dd8612450805011619d7b8447ce374c289e00549d8557f36790e1dd6256852 https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-1.5.2-linux-x86_64.zip /tmp/acp.zip
RUN unzip -jo /tmp/acp.zip '*agy_acp_server.par' '*localharness_external' -d /opt/acp && chmod 755 /opt/acp/*

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chmod=0644 package*.json ./
RUN npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
COPY --from=acp /opt/acp /opt/acp
COPY --chmod=0644 *.mjs ./
ARG PIPETS_UID=1000
RUN install -d -o "$PIPETS_UID" -m 0700 /acp-profile
ENV AGY_ACP_BIN=/opt/acp/agy_acp_server.par AGY_ACP_FORCE_FILE_STORAGE=1 GEMINI_HOME=/acp-profile SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt HOME=/tmp PI_CODING_AGENT_DIR=/app/pi JITI_FS_CACHE=false
RUN mkdir -p /app/pi/antigravity-acp-provider && echo '{"enabledTools":[]}' > /app/pi/antigravity-acp-provider/config.json
USER node
WORKDIR /tmp
