#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# 旧キー指定の直接API経路も含む退役検査。実APIへ接続しない。
exec bash scripts/test-linear-cli.sh
