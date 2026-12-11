#!/usr/bin/env bash
# .agents/skills と .cursor/skills の正本を .claude/skills から参照する。
# 同名なら .agents/skills を優先する。既存項目は上書きしない。
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -gt 1 ]] || [[ $# -eq 1 && "$1" != "--check" ]]; then
  echo "usage: bash scripts/sync-skills.sh [--check]" >&2
  exit 2
fi
mode="${1:-sync}"
agents_root=".agents/skills"
cursor_root=".cursor/skills"
link_root=".claude/skills"
shopt -s nullglob dotglob

# 管理ディレクトリ自体を外部へ向けるリンクには書き込まない。
for root in .agents "$agents_root" .cursor "$cursor_root" .claude "$link_root"; do
  if [[ -L "$root" ]] || [[ -e "$root" && ! -d "$root" ]]; then
    echo "conflict: $root must be a directory, not a symlink" >&2
    exit 1
  fi
done

skills=()
for source in "$agents_root"/*; do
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

expected_target() {
  if [[ -f "$agents_root/$1/SKILL.md" ]]; then
    echo "../../$agents_root/$1"
  elif [[ -f "$cursor_root/$1/SKILL.md" ]]; then
    echo "../../$cursor_root/$1"
  fi
}

cursor_skills=()
for source in "$cursor_root"/*; do
  if [[ -L "$source" ]]; then
    echo "invalid source: $source (only copied skills are supported in $cursor_root)" >&2
    exit 1
  fi
  name="${source##*/}"
  if [[ "$(expected_target "$name")" == "../../$cursor_root/$name" ]]; then
    cursor_skills+=("$name")
  fi
done

# 全既存項目を先に確認し、衝突時には新しいリンクも作らない。
for entry in "$link_root"/*; do
  expected="$(expected_target "${entry##*/}")"
  if [[ -z "$expected" || ! -L "$entry" || "$(readlink "$entry")" != "$expected" ]]; then
    echo "conflict: $entry (expected ${expected:-a link to an existing source})" >&2
    exit 1
  fi
done

status=0
if [[ "$mode" == sync ]]; then mkdir -p "$link_root"; fi
for name in "${skills[@]}" ${cursor_skills[@]+"${cursor_skills[@]}"}; do
  entry="$link_root/$name"
  if [[ ! -L "$entry" ]]; then
    if [[ "$mode" == --check ]]; then
      echo "missing link: $entry (run: bash scripts/sync-skills.sh)" >&2
      status=1
    else
      ln -s "$(expected_target "$name")" "$entry"
    fi
  fi
done
total=$((${#skills[@]} + ${#cursor_skills[@]}))
if [[ $status -eq 0 ]]; then echo "OK: $total skills (${#skills[@]} agents + ${#cursor_skills[@]} cursor, $mode)"; fi
exit "$status"
