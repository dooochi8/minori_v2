#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ROOT_DIR/scripts/linear"
KEY="lin_api_test_fixture_value"
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/minori-linear-test.XXXXXX")
FAKE_DIR="$WORK_DIR/bin"
LOG_DIR="$WORK_DIR/log"
CLI_TMP="$WORK_DIR/cli-tmp"
LOG_FILE="$LOG_DIR/requests.jsonl"
PAGES_FILE="$LOG_FILE.pages"
mkdir -p "$FAKE_DIR" "$LOG_DIR" "$CLI_TMP"
OUT=""
ERR=""
MODE="ok"

cleanup() {
    if [ -n "${DECOY_FILE:-}" ]; then
        rm -f -- "$DECOY_FILE"
    fi
    rm -rf -- "$WORK_DIR"
}
trap cleanup EXIT

fail() {
    printf 'FAIL: %s\n' "$1" >&2
    exit 1
}

cat >"$FAKE_DIR/curl" <<'EOF'
#!/bin/bash
set -euo pipefail

if [ -z "${LINEAR_TEST_LOG:-}" ]; then
    printf 'fake curl missing LINEAR_TEST_LOG\n' >&2
    exit 1
fi

mode="${LINEAR_TEST_MODE:-ok}"
key="${LINEAR_API_KEY:-}"
args=("$@")
url=""
data_file=""
output_file=""
max_redirs=""
retry=""
max_time=""
auth_ok=0
leak=0
location=0
proto=0
tls12=0
content_type=0

for ((i = 0; i < ${#args[@]}; i++)); do
    arg="${args[$i]}"
    next="${args[$((i + 1))]:-}"
    case "$arg" in
        --header)
            if [ "$next" = "Content-Type: application/json" ]; then
                content_type=1
            elif [[ "$next" == Authorization:* ]]; then
                leak=1
            elif [[ "$next" == @* ]]; then
                header_body=$(cat "${next#@}")
                header_line=${header_body%$'\n'}
                if [ "$header_line" = "Authorization: ${key}" ]; then
                    auth_ok=1
                fi
            fi
            ;;
        --url)
            url="$next"
            ;;
        --data-binary)
            data_file="${next#@}"
            ;;
        --output)
            output_file="$next"
            ;;
        --max-redirs)
            max_redirs="$next"
            ;;
        --retry)
            retry="$next"
            ;;
        --max-time)
            max_time="$next"
            ;;
        --proto)
            if [ "$next" = "=https" ]; then
                proto=1
            fi
            ;;
        --tlsv1.2)
            tls12=1
            ;;
        --location|-L)
            location=1
            ;;
    esac
done

for arg in "$@"; do
    if [ -n "$key" ] && [[ "$arg" == *"$key"* ]]; then
        leak=1
    fi
done
if [ -n "$data_file" ] && [ -f "$data_file" ] && grep -F -q -- "$key" "$data_file"; then
    leak=1
fi

if [ -z "$data_file" ] || [ ! -f "$data_file" ]; then
    printf 'fake curl missing body\n' >&2
    exit 1
fi

operation=$(jq -r '.operationName' "$data_file")
query=$(jq -c '.query' "$data_file")
variables=$(jq -c '.variables' "$data_file")
jq -nc \
    --arg operationName "$operation" \
    --arg url "$url" \
    --arg maxRedirs "$max_redirs" \
    --arg retry "$retry" \
    --arg maxTime "$max_time" \
    --argjson authOk "$auth_ok" \
    --argjson leak "$leak" \
    --argjson location "$location" \
    --argjson proto "$proto" \
    --argjson tls12 "$tls12" \
    --argjson contentType "$content_type" \
    --argjson query "$query" \
    --argjson variables "$variables" \
    '{operationName:$operationName, url:$url, maxRedirs:$maxRedirs, retry:$retry, maxTime:$maxTime, authOk:($authOk==1), leak:($leak==1), location:($location==1), proto:($proto==1), tls12:($tls12==1), contentType:($contentType==1), query:$query, variables:$variables}' \
    >>"$LINEAR_TEST_LOG"

write_output() {
    printf '%s' "$1" >"$output_file"
}

if [ "$mode" = "offline" ]; then
    printf 'curl: (7) connection failed\n' >&2
    exit 1
fi

if [ "$mode" = "http_401" ]; then
    write_output "$(jq -nc --arg key "$key" '{errors:[{message:("unauthorized " + $key)}]}')"
    printf '401'
    exit 0
fi

if [ "$mode" = "graphql_error" ]; then
    write_output "$(jq -nc --arg key "$key" '{errors:[{message:("bad " + $key)}]}')"
    printf '200'
    exit 0
fi

scope_json() {
    local canceled="Canceled"
    local url_key="dooochi"
    local project_name="minori_v2"
    local project_url="https://linear.app/dooochi/project/minori-v2-30a272d6c662"
    local project_slug="minori-v2-30a272d6c662"
    if [ "$mode" = "state_missing" ]; then
        canceled="NotCanceled"
    fi
    if [ "$mode" = "wrong_workspace" ]; then
        url_key="other"
    fi
    if [ "$mode" = "wrong_project_url" ]; then
        project_url="https://linear.app/dooochi/project/other-slug"
        project_slug="other-slug"
    fi
    if [ "$mode" = "project_missing" ]; then
        jq -nc --arg canceled "$canceled" --arg urlKey "$url_key" '{
            data: {
                organization: {urlKey:$urlKey},
                teams: {
                    nodes: [{
                        id: "team-uuid",
                        key: "HIRANO",
                        states: {
                            nodes: [
                                {id:"state-inbox", name:"Inbox"},
                                {id:"state-todo", name:"Todo"},
                                {id:"state-progress", name:"In Progress"},
                                {id:"state-review", name:"In Review"},
                                {id:"state-done", name:"Done"},
                                {id:"state-canceled", name:$canceled},
                                {id:"state-duplicate", name:"Duplicate"}
                            ],
                            pageInfo: {hasNextPage:false}
                        }
                    }],
                    pageInfo: {hasNextPage:false}
                },
                project: null
            }
        }'
        return 0
    fi
    jq -nc --arg canceled "$canceled" --arg urlKey "$url_key" --arg name "$project_name" --arg slug "$project_slug" --arg url "$project_url" '{
        data: {
            organization: {urlKey:$urlKey},
            teams: {
                nodes: [{
                    id: "team-uuid",
                    key: "HIRANO",
                    states: {
                        nodes: [
                            {id:"state-inbox", name:"Inbox"},
                            {id:"state-todo", name:"Todo"},
                            {id:"state-progress", name:"In Progress"},
                            {id:"state-review", name:"In Review"},
                            {id:"state-done", name:"Done"},
                            {id:"state-canceled", name:$canceled},
                            {id:"state-duplicate", name:"Duplicate"}
                        ],
                        pageInfo: {hasNextPage:false}
                    }
                }],
                pageInfo: {hasNextPage:false}
            },
            project: {id:"project-uuid", name:$name, slugId:$slug, url:$url}
        }
    }'
}

issue_object() {
    local ident="$1"
    local project_name="minori_v2"
    local project_id="project-uuid"
    local team_key="HIRANO"
    local description=""
    local state_name="Todo"
    local number="${ident#HIRANO-}"
    case "$mode" in
        out_of_project|create_wrong_project)
            project_name="other"
            project_id="other-project-uuid"
            ;;
        wrong_project_id) project_id="other-project-uuid" ;;
        wrong_team) team_key="OTHER" ;;
        echo_key) description="$key" ;;
    esac
    if [ -s "$LINEAR_TEST_LOG" ]; then
        local mapped
        mapped=$(jq -s -r '[.[] | select(.operationName=="IssueUpdate") | .variables.input.stateId // empty] | last // empty' "$LINEAR_TEST_LOG")
        case "$mapped" in
            state-progress) state_name="In Progress" ;;
            state-canceled) state_name="Canceled" ;;
            state-done) state_name="Done" ;;
        esac
        if [ -z "$mapped" ]; then
            mapped=$(jq -s -r '[.[] | select(.operationName=="IssueCreate") | .variables.input.stateId // empty] | last // empty' "$LINEAR_TEST_LOG")
            case "$mapped" in
                state-progress) state_name="In Progress" ;;
                state-canceled) state_name="Canceled" ;;
            esac
        fi
    fi
    jq -nc \
        --arg id "uuid-${number}" \
        --arg identifier "$ident" \
        --arg project "$project_name" \
        --arg projectId "$project_id" \
        --arg team "$team_key" \
        --arg description "$description" \
        --arg state "$state_name" \
        --arg title "cloud cli" \
        --arg url "https://linear.app/dooochi/issue/${ident}" \
        '{
            id:$id, identifier:$identifier, title:$title, description:$description,
            priority:2, url:$url, state:{name:$state}, project:{id:$projectId, name:$project, slugId:"minori-v2-30a272d6c662"},
            team:{key:$team}, assignee:{name:"Owner"}
        }'
}

case "$operation" in
    Scope)
        write_output "$(scope_json)"
        ;;
    Viewer)
        write_output '{"data":{"viewer":{"id":"user-me","name":"Owner"}}}'
        ;;
    UsersByEmail)
        if [ "$mode" = "assignee_missing" ]; then
            write_output '{"data":{"users":{"nodes":[],"pageInfo":{"hasNextPage":false}}}}'
        else
            write_output '{"data":{"users":{"nodes":[{"id":"user-email","name":"Owner"}],"pageInfo":{"hasNextPage":false}}}}'
        fi
        ;;
    UsersByName)
        write_output '{"data":{"users":{"nodes":[{"id":"user-name","name":"Owner"}],"pageInfo":{"hasNextPage":false}}}}'
        ;;
    IssueByIdentifier)
        ident=$(jq -r '.variables.id' "$data_file")
        if [ "$mode" = "missing_issue" ]; then
            write_output '{"errors":[{"message":"Entity not found"}],"data":{"issue":null}}'
        else
            write_output "$(jq -nc --argjson issue "$(issue_object "$ident")" '{data:{issue:$issue}}')"
        fi
        ;;
    Issues)
        if [ "$mode" = "paginate" ]; then
            page=1
            if [ -f "$PAGES_FILE" ]; then
                page=$(cat "$PAGES_FILE")
                page=$((page + 1))
            fi
            printf '%s' "$page" >"$PAGES_FILE"
            if [ "$page" -eq 1 ]; then
                write_output "$(jq -nc '{
                    data:{issues:{
                        nodes:[range(50) | {
                            id:("uuid-\(.+1)"),
                            identifier:("HIRANO-\(.+1)"),
                            title:"t",
                            priority:0,
                            url:"https://linear.app/dooochi/issue/x",
                            state:{name:"Todo"},
                            project:{id:"project-uuid", name:"minori_v2"},
                            team:{key:"HIRANO"}
                        }],
                        pageInfo:{hasNextPage:true, endCursor:"c1"}
                    }}
                }')"
            else
                write_output '{"data":{"issues":{"nodes":[{"id":"uuid-51","identifier":"HIRANO-51","title":"t","priority":0,"url":"https://linear.app/dooochi/issue/HIRANO-51","state":{"name":"Todo"},"project":{"id":"project-uuid","name":"minori_v2"},"team":{"key":"HIRANO"}}],"pageInfo":{"hasNextPage":false,"endCursor":"c2"}}}}'
            fi
        elif [ "$mode" = "empty" ]; then
            write_output '{"data":{"issues":{"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}'
        elif [ "$mode" = "out_of_project" ]; then
            write_output '{"data":{"issues":{"nodes":[{"id":"uuid-9","identifier":"HIRANO-9","title":"x","priority":0,"url":"https://linear.app/dooochi/issue/HIRANO-9","state":{"name":"Todo"},"project":{"id":"other-project-uuid","name":"other"},"team":{"key":"HIRANO"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}'
        elif [ "$mode" = "wrong_team" ]; then
            write_output '{"data":{"issues":{"nodes":[{"id":"uuid-9","identifier":"HIRANO-9","title":"x","priority":0,"url":"https://linear.app/dooochi/issue/HIRANO-9","state":{"name":"Todo"},"project":{"id":"project-uuid","name":"minori_v2"},"team":{"key":"OTHER"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}'
        else
            write_output "$(jq -nc --argjson issue "$(issue_object "HIRANO-447")" '{data:{issues:{nodes:[$issue], pageInfo:{hasNextPage:false, endCursor:null}}}}')"
        fi
        ;;
    IssueCreate)
        write_output '{"data":{"issueCreate":{"success":true,"issue":{"id":"uuid-500","identifier":"HIRANO-500"}}}}'
        ;;
    IssueUpdate)
        write_output '{"data":{"issueUpdate":{"success":true,"issue":{"id":"uuid-447","identifier":"HIRANO-447"}}}}'
        ;;
    CommentCreate)
        write_output '{"data":{"commentCreate":{"success":true,"comment":{"id":"comment-1"}}}}'
        ;;
    CommentById)
        comment_id=$(jq -r '.variables.id' "$data_file")
        comment_body=""
        comment_issue="uuid-447"
        if [ -s "$LINEAR_TEST_LOG" ]; then
            comment_body=$(jq -s -r '[.[] | select(.operationName=="CommentCreate") | .variables.input.body] | last // empty' "$LINEAR_TEST_LOG")
            comment_issue=$(jq -s -r '[.[] | select(.operationName=="CommentCreate") | .variables.input.issueId] | last // empty' "$LINEAR_TEST_LOG")
        fi
        if [ "$mode" = "comment_body_mismatch" ]; then
            comment_body="different body"
        fi
        if [ "$mode" = "comment_issue_mismatch" ]; then
            comment_issue="other-uuid"
        fi
        write_output "$(jq -nc --arg id "$comment_id" --arg body "$comment_body" --arg issueId "$comment_issue" \
            '{data:{comment:{id:$id, body:$body, issueId:$issueId, issue:{id:$issueId}}}}')"
        ;;
    *)
        write_output '{"errors":[{"message":"unexpected operation"}]}'
        ;;
esac

printf '200'
EOF
chmod +x "$FAKE_DIR/curl"

reset() {
    MODE="${1:-ok}"
    : >"$LOG_FILE"
    rm -f -- "$PAGES_FILE"
}

run_api() {
    local status=0
    local out_file err_file
    out_file=$(mktemp)
    err_file=$(mktemp)
    set +e
    env \
        PATH="$FAKE_DIR:$PATH" \
        LINEAR_API_KEY="$KEY" \
        LINEAR_TEST_LOG="$LOG_FILE" \
        LINEAR_TEST_MODE="$MODE" \
        PAGES_FILE="$PAGES_FILE" \
        TMPDIR="$CLI_TMP" \
        MINORI_LINEAR_TOOLS="/nonexistent/linear-tools" \
        MINORI_LINEAR_DRY_RUN=0 \
        "$CLI" "$@" >"$out_file" 2>"$err_file"
    status=$?
    set -e
    OUT=$(cat "$out_file")
    ERR=$(cat "$err_file")
    rm -f -- "$out_file" "$err_file"
    if printf '%s%s' "$OUT" "$ERR" | grep -F -q -- "$KEY"; then
        fail "output leaked LINEAR_API_KEY during: $*"
    fi
    local leftover
    leftover=$(find "$CLI_TMP" -name 'minori-linear.*' 2>/dev/null || true)
    if [ -n "$leftover" ]; then
        find "$CLI_TMP" -name 'minori-linear.*' -exec rm -f -- {} +
        fail "temp file left behind after: $*"
    fi
    return "$status"
}

ops() {
    local line name names=""
    [ -s "$LOG_FILE" ] || return 0
    while IFS= read -r line; do
        name=$(printf '%s' "$line" | jq -r '.operationName')
        if [ -z "$names" ]; then
            names=$name
        else
            names="$names,$name"
        fi
    done <"$LOG_FILE"
    printf '%s' "$names"
}

assert_ops() {
    local actual
    actual=$(ops)
    [ "$actual" = "$1" ] || fail "operations want [$1] got [$actual]"
}

assert_no_curl() {
    [ ! -s "$LOG_FILE" ] || fail "curl was called: $(ops)"
}

assert_transport() {
    local bad
    [ -s "$LOG_FILE" ] || fail "expected a GraphQL request"
    bad=$(jq -s '[.[] | select(
        .authOk != true or .leak != false or .url != "https://api.linear.app/graphql"
        or .maxRedirs != "0" or .retry != "0" or .maxTime != "30" or .location != false
        or .proto != true or .tls12 != true or .contentType != true
    )] | length' "$LOG_FILE")
    [ "$bad" = "0" ] || fail "transport contract failed"
    if grep -F -q -- "$KEY" "$LOG_FILE"; then
        fail "request log contains LINEAR_API_KEY"
    fi
    if jq -r '.query' "$LOG_FILE" | grep -Eiq 'delete|remove|purge|trash|archive'; then
        fail "GraphQL query contains a destructive word"
    fi
}

assert_status() {
    local want="$1"
    shift
    local status=0
    run_api "$@" || status=$?
    [ "$status" -eq "$want" ] || fail "status want $want got $status for: $*"
}

check() {
    printf 'check %s\n' "$1"
}

if grep -E -n 'issueDelete|commentDelete|projectDelete|issueArchive|permanentlyDelete|trashed|linear_token' "$CLI"; then
    fail "CLI source contains a destructive mutation or a token file"
fi

check "query guard allows description"
(
    # shellcheck disable=SC1090
    source "$CLI"
    assert_query_allowed 'query IssueByIdentifier { issue(id: "HIRANO-1") { description title } }'
)

check "query guard rejects delete and trash"
status=0
(
    # shellcheck disable=SC1090
    source "$CLI"
    assert_query_allowed 'mutation { issueDelete(id: "1") { success } }'
) >/dev/null 2>&1 || status=$?
[ "$status" -eq 64 ] || fail "issueDelete guard status $status"
status=0
(
    # shellcheck disable=SC1090
    source "$CLI"
    assert_query_allowed 'mutation { issueUpdate(id: "1", input: { trashed: true }) { success } }'
) >/dev/null 2>&1 || status=$?
[ "$status" -eq 64 ] || fail "trash guard status $status"

check "delete remove purge"
for command in delete remove purge; do
    reset ok
    assert_status 64 "$command" --id HIRANO-447
    assert_no_curl
    printf '%s' "$ERR" | grep -F -q "自動削除" || fail "$command message"
done

check "help does not call curl"
reset ok
assert_status 0 help
assert_no_curl
printf '%s' "$OUT" | grep -F -q "https://api.linear.app/graphql" || fail "help missing endpoint"

check "dry-run is refused when the key is set"
reset ok
status=0
env PATH="$FAKE_DIR:$PATH" LINEAR_API_KEY="$KEY" LINEAR_TEST_LOG="$LOG_FILE" LINEAR_TEST_MODE=ok \
    MINORI_LINEAR_DRY_RUN=1 "$CLI" list --limit 1 >"$WORK_DIR/dry.out" 2>"$WORK_DIR/dry.err" || status=$?
[ "$status" -ne 0 ] || fail "dry-run succeeded"
assert_no_curl
if grep -F -q -- "$KEY" "$WORK_DIR/dry.out" "$WORK_DIR/dry.err"; then
    fail "dry-run leaked the key"
fi
grep -F -q "dry-run" "$WORK_DIR/dry.err" || fail "dry-run message"

check "malformed key does not call curl"
reset ok
status=0
env PATH="$FAKE_DIR:$PATH" LINEAR_API_KEY=$'lin_api_bad\nX-Evil: 1' LINEAR_TEST_LOG="$LOG_FILE" \
    "$CLI" list --limit 1 >"$WORK_DIR/bad.out" 2>"$WORK_DIR/bad.err" || status=$?
[ "$status" -ne 0 ] || fail "malformed key succeeded"
assert_no_curl
if grep -F -q "X-Evil" "$WORK_DIR/bad.out" "$WORK_DIR/bad.err"; then
    fail "malformed key echoed a header"
fi
grep -F -q "形式が不正" "$WORK_DIR/bad.err" || fail "malformed key message"

check "scope overrides and bad limits do not call curl"
reset ok
assert_status 1 list --project other
assert_no_curl
reset ok
assert_status 1 list --team other
assert_no_curl
reset ok
assert_status 1 list --limit 0
assert_no_curl
reset ok
assert_status 1 list --limit 251
assert_no_curl
reset ok
assert_status 1 list --limit 1 --limit 2
assert_no_curl
reset ok
assert_status 1 get
assert_no_curl
reset ok
assert_status 1 update --id HIRANO-447
assert_no_curl
reset ok
assert_status 1 comment --id HIRANO-447 --body hello
assert_no_curl

check "list default filter"
reset ok
assert_status 0 list
assert_transport
assert_ops "Scope,Issues"
jq -s -e '.[0].variables.projectSlug == "minori-v2-30a272d6c662" and .[1].variables.first == 50 and (.[1].variables | has("after") | not) and .[1].variables.filter.team.key.eq == "HIRANO" and .[1].variables.filter.project.id.eq == "project-uuid"' "$LOG_FILE" >/dev/null \
    || fail "default list variables"
printf '%s' "$OUT" | jq -e '.hasNextPage == false and (.issues | length == 1) and .issues[0].id == "HIRANO-447" and .issues[0].project == "minori_v2" and .issues[0].teamKey == "HIRANO"' >/dev/null \
    || fail "list output"

check "list state and limit"
reset ok
assert_status 0 list --state Todo --limit 1
assert_transport
assert_ops "Scope,Issues"
jq -s -e '.[1].variables.first == 1 and .[1].variables.filter.state.name.eq == "Todo"' "$LOG_FILE" >/dev/null \
    || fail "state filter"
reset ok
assert_status 1 list --state Missing
assert_ops "Scope"
printf '%s' "$ERR" | grep -F -q "状態" || fail "missing state message"

check "list refuses issues outside the project and team"
reset out_of_project
assert_status 1 list --limit 1
assert_ops "Scope,Issues"
printf '%s' "$ERR" | grep -F -q "接続先Projectが一致しません" || fail "project refusal"
reset wrong_team
assert_status 1 list --limit 1
printf '%s' "$ERR" | grep -F -q "接続先Teamが一致しません" || fail "team refusal"

check "list paginates past 50"
reset paginate
assert_status 0 list --limit 51
assert_transport
assert_ops "Scope,Issues,Issues"
jq -s -e '.[1].variables.first == 50 and (.[1].variables | has("after") | not) and .[2].variables.first == 1 and .[2].variables.after == "c1"' "$LOG_FILE" >/dev/null \
    || fail "page variables"
printf '%s' "$OUT" | jq -e '.hasNextPage == false and (.issues | length == 51) and .issues[0].id == "HIRANO-1" and .issues[50].id == "HIRANO-51"' >/dev/null \
    || fail "page output"

check "get in scope and redact a mirrored key"
reset ok
assert_status 0 get --id HIRANO-447
assert_transport
assert_ops "Scope,IssueByIdentifier"
printf '%s' "$OUT" | jq -e '.id == "HIRANO-447" and .project == "minori_v2" and .projectId == "project-uuid" and .teamKey == "HIRANO" and .readBack.projectId == "project-uuid"' >/dev/null \
    || fail "get output"
reset echo_key
assert_status 0 get --id HIRANO-447
desc=$(printf '%s' "$OUT" | jq -r '.description')
[ "$desc" = "[REDACTED]" ] || fail "description was not redacted"

check "get refuses out of scope and missing issues"
reset out_of_project
assert_status 1 get --id HIRANO-447
assert_ops "Scope,IssueByIdentifier"
[ -z "$OUT" ] || fail "out of project get printed a body"
printf '%s' "$ERR" | grep -F -q "Project minori_v2" || fail "get project message"
reset wrong_team
assert_status 1 get --id HIRANO-447
printf '%s' "$ERR" | grep -F -q "Team hirano" || fail "get team message"
reset missing_issue
assert_status 1 get --id HIRANO-447
[ -z "$OUT" ] || fail "missing get printed a body"

check "update sends state and does not leave the project"
reset ok
assert_status 0 update --id HIRANO-447 --state "In Progress" --priority 0
assert_transport
assert_ops "Scope,IssueByIdentifier,IssueUpdate,IssueByIdentifier"
jq -s -e '.[2].variables.id == "uuid-447" and .[2].variables.input.stateId == "state-progress" and .[2].variables.input.priority == 0 and (. [2].variables.input | has("trashed") or has("teamId") or has("projectId") | not)' "$LOG_FILE" >/dev/null \
    || fail "update variables"
printf '%s' "$OUT" | jq -e '.id == "HIRANO-447" and .state == "In Progress" and .project == "minori_v2"' >/dev/null \
    || fail "update output"
reset out_of_project
assert_status 1 update --id HIRANO-447 --title "next"
assert_ops "Scope,IssueByIdentifier"
[ -z "$OUT" ] || fail "out of scope update printed a body"

check "comment uses the issue uuid"
reset ok
assert_status 0 comment --issue-id HIRANO-447 --body "確認した"
assert_transport
assert_ops "Scope,IssueByIdentifier,CommentCreate,CommentById"
jq -s -e '.[2].variables.input.issueId == "uuid-447" and .[2].variables.input.body == "確認した" and .[3].variables.id == "comment-1"' "$LOG_FILE" >/dev/null \
    || fail "comment variables"
printf '%s' "$OUT" | jq -e '.ok == true and .id == "HIRANO-447" and .project == "minori_v2" and .commentId == "comment-1" and .body == "確認した"' >/dev/null \
    || fail "comment output"
reset out_of_project
assert_status 1 comment --issue-id HIRANO-447 --body "nope"
assert_ops "Scope,IssueByIdentifier"

check "cancel records the reason then sets Canceled"
reset ok
assert_status 0 cancel --id HIRANO-447 --reason "please delete the draft"
assert_transport
assert_ops "Scope,IssueByIdentifier,CommentCreate,CommentById,IssueUpdate,IssueByIdentifier"
jq -s -e '.[2].variables.input.body == "please delete the draft" and .[2].variables.input.issueId == "uuid-447" and .[3].operationName == "CommentById" and .[4].variables.input.stateId == "state-canceled" and (.[4].variables.input | has("trashed") | not)' "$LOG_FILE" >/dev/null \
    || fail "cancel variables"
printf '%s' "$OUT" | jq -e '.id == "HIRANO-447" and .state == "Canceled" and .project == "minori_v2"' >/dev/null \
    || fail "cancel output"
reset out_of_project
assert_status 1 cancel --id HIRANO-447 --reason "please delete the draft"
assert_ops "Scope,IssueByIdentifier"
reset state_missing
assert_status 1 cancel --id HIRANO-447 --reason "no state"
assert_ops "Scope,IssueByIdentifier"

check "create pins team and project"
reset ok
assert_status 0 create --title "機能名" --state "In Progress" --priority 2 --description "本文" --assignee me
assert_transport
assert_ops "Scope,Viewer,IssueCreate,IssueByIdentifier"
jq -s -e '.[2].variables.input.teamId == "team-uuid" and .[2].variables.input.projectId == "project-uuid" and .[2].variables.input.title == "機能名" and .[2].variables.input.stateId == "state-progress" and .[2].variables.input.priority == 2 and .[2].variables.input.assigneeId == "user-me" and .[2].variables.input.description == "本文"' "$LOG_FILE" >/dev/null \
    || fail "create variables"
printf '%s' "$OUT" | jq -e '.id == "HIRANO-500" and .project == "minori_v2" and .teamKey == "HIRANO"' >/dev/null \
    || fail "create output"
reset ok
assert_status 0 create --title "メール" --assignee "owner@example.com"
jq -s -e '.[1].operationName == "UsersByEmail" and .[1].variables.email == "owner@example.com" and .[2].variables.input.assigneeId == "user-email"' "$LOG_FILE" >/dev/null \
    || fail "email assignee"
reset ok
assert_status 0 create --title "名前" --assignee "Owner"
jq -s -e '.[1].operationName == "UsersByName" and .[1].variables.name == "Owner" and .[2].variables.input.assigneeId == "user-name"' "$LOG_FILE" >/dev/null \
    || fail "name assignee"
reset assignee_missing
assert_status 1 create --title "メール" --assignee "missing@example.com"
assert_ops "Scope,UsersByEmail"
reset ok
assert_status 1 create --state Todo
assert_no_curl
reset ok
assert_status 1 create --title "機能名" --state Missing
assert_ops "Scope"
reset create_wrong_project
assert_status 1 create --title "機能名"
assert_ops "Scope,IssueCreate,IssueByIdentifier"
printf '%s' "$ERR" | grep -F -q "HIRANO-500" || fail "create readback did not name the issue"
if jq -r '.query' "$LOG_FILE" | grep -Eiq 'delete|remove|purge|trash|archive'; then
    fail "create rollback used a destructive query"
fi

check "doctor"
reset ok
assert_status 0 doctor
assert_transport
assert_ops "Scope,Issues"
printf '%s' "$OUT" | jq -e '.ok == true and .team == "hirano" and .project == "minori_v2" and .tools == "graphql" and .transport == "graphql" and .deleteCommand == false and .visibleIssues == 1' >/dev/null \
    || fail "doctor output"
if printf '%s' "$OUT" | grep -F -q "iCloud"; then
    fail "doctor printed the local tools path"
fi
reset empty
assert_status 0 doctor
printf '%s' "$OUT" | jq -e '.visibleIssues == 0 and .ok == true' >/dev/null || fail "empty doctor"
reset project_missing
assert_status 1 doctor
assert_ops "Scope"
reset ok
assert_status 1 doctor --limit 1
assert_no_curl

check "graphql and http failures redact the key"
reset graphql_error
assert_status 1 list --limit 1
printf '%s' "$ERR" | grep -F -q "[REDACTED]" || fail "graphql error was not redacted"
reset http_401
assert_status 1 list --limit 1
printf '%s' "$ERR" | grep -F -q "[REDACTED]" || fail "http error was not redacted"
printf '%s' "$ERR" | grep -F -q "HTTP 401" || fail "http status missing"
reset offline
assert_status 1 list --limit 1
printf '%s' "$ERR" | grep -F -q "接続できませんでした" || fail "offline message"

check "writes require the documented workspace and project id"
reset wrong_workspace
assert_status 1 create --title "機能名"
assert_ops "Scope"
printf '%s' "$ERR" | grep -F -q "urlKey" || fail "workspace message"
reset wrong_project_url
assert_status 1 update --id HIRANO-447 --title "next"
assert_ops "Scope"
printf '%s' "$ERR" | grep -F -q "Project URL" || fail "project url message"
reset wrong_project_id
assert_status 1 get --id HIRANO-447
assert_ops "Scope,IssueByIdentifier"
printf '%s' "$ERR" | grep -F -q "Project IDが一致しません" || fail "project id message"
[ -z "$OUT" ] || fail "same-name project was printed"

check "comment readback must match issue and body"
reset comment_body_mismatch
assert_status 1 comment --issue-id HIRANO-447 --body "確認した"
assert_ops "Scope,IssueByIdentifier,CommentCreate,CommentById"
printf '%s' "$ERR" | grep -F -q "本文" || fail "comment body message"
reset comment_issue_mismatch
assert_status 1 comment --issue-id HIRANO-447 --body "確認した"
assert_ops "Scope,IssueByIdentifier,CommentCreate,CommentById"
printf '%s' "$ERR" | grep -F -q "Issue ID" || fail "comment issue message"
reset comment_body_mismatch
assert_status 1 cancel --id HIRANO-447 --reason "please delete the draft"
assert_ops "Scope,IssueByIdentifier,CommentCreate,CommentById"
printf '%s' "$ERR" | grep -F -q "本文" || fail "cancel stopped after comment readback"

check "temp scan stays inside the test directory"
DECOY_FILE=$(mktemp /tmp/minori-linear.XXXXXX)
printf 'keep' >"$DECOY_FILE"
reset ok
assert_status 0 doctor
if [ ! -f "$DECOY_FILE" ]; then
    fail "shared temp file was removed"
fi
rm -f -- "$DECOY_FILE"
DECOY_FILE=""

printf 'linear api tests: OK\n'
