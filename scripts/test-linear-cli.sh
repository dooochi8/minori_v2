#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ROOT_DIR/scripts/linear"
unset LINEAR_API_KEY || true

assert_contains() {
    local haystack="$1"
    local needle="$2"
    printf '%s' "$haystack" | grep -F -- "$needle" >/dev/null || {
        printf 'missing: %s\n' "$needle" >&2
        exit 1
    }
}

list_output=$(MINORI_LINEAR_DRY_RUN=1 "$CLI" list --state Todo --limit 10)
assert_contains "$list_output" 'linear-list.sh'
assert_contains "$list_output" 'arg=<--team>'
assert_contains "$list_output" 'arg=<hirano>'
assert_contains "$list_output" 'arg=<--project>'
assert_contains "$list_output" 'arg=<minori_v2>'

create_output=$(MINORI_LINEAR_DRY_RUN=1 "$CLI" create --title Test --state Todo)
assert_contains "$create_output" 'linear-create.sh'
assert_contains "$create_output" 'arg=<--team>'
assert_contains "$create_output" 'arg=<hirano>'
assert_contains "$create_output" 'arg=<--project>'
assert_contains "$create_output" 'arg=<minori_v2>'

update_output=$(MINORI_LINEAR_DRY_RUN=1 "$CLI" update --id HIRANO-394 --state 'In Progress')
assert_contains "$update_output" 'linear-update.sh'
assert_contains "$update_output" 'arg=<HIRANO-394>'

if MINORI_LINEAR_DRY_RUN=1 "$CLI" list --project another >/dev/null 2>&1; then
    printf 'scope override was not rejected\n' >&2
    exit 1
fi

if MINORI_LINEAR_DRY_RUN=1 "$CLI" delete --id HIRANO-394 >/dev/null 2>&1; then
    printf 'delete command was not rejected\n' >&2
    exit 1
fi

printf 'linear cli tests: OK\n'
