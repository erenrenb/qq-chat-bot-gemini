#!/usr/bin/env bash
set -eu
umask 077

export HAKIMI_APP_DIR=/opt/gemini-qq
export HAKIMI_DATA_DIR=/var/lib/gemini-qq
export HAKIMI_NAPCAT_CWD="$HAKIMI_DATA_DIR"
export HAKIMI_NAPCAT_ENTRYPOINT="$HAKIMI_APP_DIR/native/qq.sh"
export HAKIMI_NAPCAT_CONFIG_DIR="$HAKIMI_DATA_DIR/napcat/config"
export HAKIMI_NAPCAT_WEBUI_HOST=127.0.0.1
export HAKIMI_NAPCAT_WEBUI_DISABLED=1
export HAKIMI_PYTHON="$HAKIMI_APP_DIR/venv/bin/python"
export HAKIMI_DSH_CLI="$HAKIMI_APP_DIR/cli/lib/node_modules/@deepseek-ai/dsh/lib/bin.js"
export PATH="$HAKIMI_APP_DIR/node/bin:$HAKIMI_APP_DIR/cli/bin:$PATH"
export TZ=Asia/Shanghai

node --env-file="$HAKIMI_DATA_DIR/settings.env" "$HAKIMI_APP_DIR/scripts/init-cloud.mjs"
exec node "$HAKIMI_APP_DIR/scripts/supervisor.mjs"
