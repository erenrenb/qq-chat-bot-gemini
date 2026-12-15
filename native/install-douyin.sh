#!/usr/bin/env bash
set -euo pipefail

app=$1
python=$2
requirements="$app/dsh-profile/node_modules/dsh-douyin-life/vendor/douyin-mcp/requirements.txt"
test -s "$requirements"

echo 'Installing Douyin video analysis and browser dependencies...'
apt-get -y --no-install-recommends --no-remove install ffmpeg fonts-noto-cjk xvfb xauth
"$python" -m pip install --disable-pip-version-check -r "$requirements"
PLAYWRIGHT_BROWSERS_PATH="$app/playwright" "$python" -m playwright install --with-deps chromium
"$python" -c 'import mcp, playwright, faster_whisper, numpy, httpx'
