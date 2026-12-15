FROM node:24-bookworm-slim AS node-runtime
FROM mlikiowa/napcat-docker:latest

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Shanghai \
    DSH_HOME=/data/dsh-home \
    HAKIMI_PYTHON=/opt/hakimi-venv/bin/python \
    NODE_OPTIONS="--max-old-space-size=384" \
    NODE_USE_ENV_PROXY=1 \
    NAPCAT_UID=0 \
    NAPCAT_GID=0

# 1. System tools + Python 3 venv for edge-tts (unlimited free TTS) & Pillow (GIF vision)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates libatomic1 libstdc++6 tzdata python3 python3-venv \
    && ln -snf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone \
    && rm -rf /var/lib/apt/lists/*

# Node must be >=24.9 for DSH. The Node stage follows the target architecture.
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version

# 3. Lightweight Python venv (edge-tts + Pillow)
RUN python3 -m venv /opt/hakimi-venv \
    && /opt/hakimi-venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/hakimi-venv/bin/pip install --no-cache-dir edge-tts pillow

# 4. Install DeepSeek Harness CLI (0.2.2-rc.5) and QQ plugin (1.6.0)
RUN npm install -g @deepseek-ai/dsh@0.2.2-rc.5 && npm cache clean --force

WORKDIR /opt/hakimi
COPY templates/package.json /opt/hakimi/dsh-profile/package.json
COPY templates/dsh-douyin-life.tgz /opt/hakimi/dsh-profile/dsh-douyin-life.tgz
RUN cd /opt/hakimi/dsh-profile \
    && npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# 5. Overlay Hakimi custom enhancements (online meme search, GIF vision, Kolors imagegen, hybrid TTS voice, 429 failover)
COPY patches/ /opt/hakimi/dsh-profile/node_modules/

# 6. Copy cloud templates & orchestration scripts
COPY templates/ /opt/hakimi/templates/
COPY scripts/ /opt/hakimi/scripts/
RUN node /opt/hakimi/scripts/link-dsh-llm.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" /opt/hakimi/dsh-profile
COPY native/install-douyin.sh /opt/hakimi/install-douyin.sh
RUN bash /opt/hakimi/install-douyin.sh /opt/hakimi /opt/hakimi-venv/bin/python
RUN sed -i 's/\r$//' /opt/hakimi/scripts/start-all.sh \
    && chmod +x /opt/hakimi/scripts/start-all.sh

# 7. Build-time syntax & plugin verification
RUN for f in /opt/hakimi/dsh-profile/node_modules/dsh-qq-access/lib/*.mjs /opt/hakimi/scripts/*.mjs; do \
      node --check "$f" || exit 1; \
    done \
    && /opt/hakimi-venv/bin/python -c "import edge_tts, PIL; print('PY_OK')"

WORKDIR /app
VOLUME ["/data"]

# Only the NapCat panel is published, on the host loopback interface.
EXPOSE 6099

ENTRYPOINT ["/bin/bash", "/opt/hakimi/scripts/start-all.sh"]
