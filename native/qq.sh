#!/usr/bin/env bash
set -eu
export NAPCAT_WORKDIR="$HAKIMI_DATA_DIR/napcat"
export NAPCAT_DISABLE_BYPASS=1
exec xvfb-run -a /opt/QQ/qq --no-sandbox -q "$ACCOUNT"
