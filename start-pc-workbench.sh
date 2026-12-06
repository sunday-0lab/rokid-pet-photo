#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
echo "正在启动 PET ATELIER 电脑端建档与时光明信片服务 (默认端口 8788)..."
node companion-web/server.js
