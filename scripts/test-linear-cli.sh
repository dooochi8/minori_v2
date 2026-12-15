#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test_root=$(mktemp -d "${TMPDIR:-/tmp}/minori-linear-retired.XXXXXX")
trap 'rm -rf -- "$test_root"' EXIT
mkdir "$test_root/bin" "$test_root/legacy"
for command in curl gh jq security python3; do
  cat >"$test_root/bin/$command" <<'STUB'
#!/usr/bin/env bash
printf 'unexpected call\n' >>"$REFUSAL_TRACE"
exit 99
STUB
  chmod +x "$test_root/bin/$command"
done
for command in list get create update comment cancel; do
  cp "$test_root/bin/curl" "$test_root/legacy/linear-$command.sh"
done
export REFUSAL_TRACE="$test_root/trace"
export PATH="$test_root/bin:$PATH"
export MINORI_LINEAR_TOOLS="$test_root/legacy"
for key in '' 'lin_api_test-retired-key'; do
  export LINEAR_API_KEY="$key"
  for command in '' --help doctor list get create update comment cancel delete remove purge; do
    status=0
    bash scripts/linear "$command" --id HIRANO-447 --body 'retired' >"$test_root/out" 2>"$test_root/err" || status=$?
    [[ "$status" -eq 64 ]] || { echo "expected refusal for $command, got $status" >&2; exit 1; }
    [[ ! -s "$test_root/out" ]] || { echo 'unexpected stdout' >&2; exit 1; }
    message=$(<"$test_root/err")
    [[ $message == *docs/linear.md* && $message == *'Linear MCP'* ]] || { echo 'missing Linear guidance' >&2; exit 1; }
    [[ $message != *docs/github.md* ]] || { echo 'stale GitHub guidance' >&2; exit 1; }
    [[ ! -e "$REFUSAL_TRACE" ]] || { echo 'authentication/network/legacy helper called' >&2; exit 1; }
  done
done
printf 'linear retirement tests: OK (24 invocations, no authentication/network/helper calls)\n'
