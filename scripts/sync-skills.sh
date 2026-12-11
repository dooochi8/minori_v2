#!/usr/bin/env bash
# .agents/skills（pstack）と .cursor/skills（mattpocock）の正本を .claude/skills から参照する。既存項目は上書きしない。
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -gt 1 ]] || [[ $# -eq 1 && "$1" != "--check" ]]; then
  echo "usage: bash scripts/sync-skills.sh [--check]" >&2
  exit 2
fi
mode="${1:-sync}"
primary_root=".agents/skills"
secondary_root=".cursor/skills"
link_root=".claude/skills"
shopt -s nullglob dotglob

# 管理ディレクトリ自体を外部へ向けるリンクには書き込まない。
for root in .agents "$primary_root" .claude "$link_root" .cursor "$secondary_root"; do
  if [[ -L "$root" ]] || [[ -e "$root" && ! -d "$root" ]]; then
    echo "conflict: $root must be a directory, not a symlink" >&2
    exit 1
  fi
done

is_skill_dir() {
  [[ -d "$1" && ! -L "$1" && -f "$1/SKILL.md" ]]
}

link_target() {
  if is_skill_dir "$primary_root/$1"; then
    echo "../../$primary_root/$1"
  elif is_skill_dir "$secondary_root/$1"; then
    echo "../../$secondary_root/$1"
  fi
}

skills=()
for source in "$primary_root"/*; do
  if ! is_skill_dir "$source"; then
    echo "invalid source: $source" >&2
    exit 1
  fi
  skills+=("${source##*/}")
done
if [[ ${#skills[@]} -eq 0 ]]; then
  echo "no skills found" >&2
  exit 1
fi
primary_count=${#skills[@]}
for source in "$secondary_root"/*; do
  name="${source##*/}"
  if [[ -f "$source" && ! -L "$source" ]]; then continue; fi
  if ! is_skill_dir "$source"; then
    echo "invalid source: $source" >&2
    exit 1
  fi
  if [[ "$(link_target "$name")" == "../../$secondary_root/$name" ]]; then
    skills+=("$name")
  fi
done

# 全既存項目を先に確認し、衝突時には新しいリンクも作らない。
for entry in "$link_root"/*; do
  name="${entry##*/}"
  expected="$(link_target "$name")"
  if [[ -z "$expected" || ! -L "$entry" ]] || [[ "$(readlink "$entry")" != "$expected" ]]; then
    echo "conflict: $entry (expected ${expected:-a link to an existing source}; remove it by hand and re-run if intended)" >&2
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
      ln -s "$(link_target "$name")" "$entry"
    fi
  fi
done
if [[ $status -eq 0 ]]; then
  echo "OK: ${#skills[@]} skills ($primary_count from $primary_root, $((${#skills[@]} - primary_count)) from $secondary_root) ($mode)"
fi
exit "$status"
