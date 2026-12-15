#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo "  Hakimi QQ AI Agent (Cloud 24/7 All-in-One Container)"
echo "  Data Volume: /data"
echo "  NapCat WebUI: port 6099 (QR login)"
echo "============================================================"

umask 077
# Compose directly mounts NapCat data directories to retain the QR login.
node /opt/hakimi/scripts/init-cloud.mjs

# Wait for the configured QQ login before starting DSH.
exec node /opt/hakimi/scripts/supervisor.mjs
