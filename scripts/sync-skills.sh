#!/usr/bin/env bash
# .agents/skills の正本を .claude/skills から参照する。既存項目は上書きしない。
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -gt 1 ]] || [[ $# -eq 1 && "$1" != "--check" ]]; then
  echo "usage: bash scripts/sync-skills.sh [--check]" >&2
  exit 2
fi
mode="${1:-sync}"
source_root=".agents/skills"
link_root=".claude/skills"
shopt -s nullglob dotglob

# 管理ディレクトリ自体を外部へ向けるリンクには書き込まない。
for root in .agents "$source_root" .claude "$link_root"; do
  if [[ -L "$root" ]] || [[ -e "$root" && ! -d "$root" ]]; then
    echo "conflict: $root must be a directory, not a symlink" >&2
    exit 1
  fi
done

skills=()
for source in "$source_root"/*; do
  if [[ ! -d "$source" || -L "$source" || ! -f "$source/SKILL.md" ]]; then
    echo "invalid source: $source" >&2
    exit 1
  fi
  skills+=("${source##*/}")
done
if [[ ${#skills[@]} -eq 0 ]]; then
  echo "no skills found" >&2
  exit 1
fi

# 全既存項目を先に確認し、衝突時には新しいリンクも作らない。
for entry in "$link_root"/*; do
  name="${entry##*/}"
  expected="../../.agents/skills/$name"
  if [[ ! -L "$entry" || ! -f "$source_root/$name/SKILL.md" ]] ||
    [[ "$(readlink "$entry")" != "$expected" ]]; then
    echo "conflict: $entry (expected $expected with a source)" >&2
    exit 1
  fi
done

status=0
if [[ "$mode" == sync ]]; then mkdir -p "$link_root"; fi
for name in "${skills[@]}"; do
  entry="$link_root/$name"
  if [[ ! -L "$entry" ]]; then
    if [[ "$mode" == --check ]]; then
      echo "missing link: $entry (run: bash scripts/sync-skills.sh)" >&2
      status=1
    else
      ln -s "../../.agents/skills/$name" "$entry"
    fi
  fi
done
if [[ $status -eq 0 ]]; then echo "OK: ${#skills[@]} skills ($mode)"; fi
exit "$status"
