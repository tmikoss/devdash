#!/bin/bash
set -uo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
DATA="$DIR/data"
CONFIG="$DIR/projects.json"
TIMEOUT_SECONDS="${DEVDASH_TIMEOUT_SECONDS:-30}"
CATALOG_MAX_AGE_SECONDS="${DEVDASH_CATALOG_MAX_AGE_SECONDS:-86400}"
CATALOG_LIMIT="${DEVDASH_CATALOG_LIMIT:-1000}"
# The Sentry CLI caches GET responses, which would replay old error counts.
export SENTRY_NO_CACHE=1
export SENTRY_CLI_NO_TELEMETRY=1
export DO_NOT_TRACK=1
# The twg installer puts twg in ~/.local/bin, which the PATH of the launchd agent does not include.
export PATH="$PATH:$HOME/.local/bin"

log() {
  echo "devdash: $*" >&2
}

stamp() {
  local line
  while IFS= read -r line; do
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $line"
  done
}

with_timeout() {
  "$@" &
  local pid=$!
  (sleep "$TIMEOUT_SECONDS" && kill "$pid") > /dev/null 2>&1 &
  local watcher=$!
  local status=0
  wait "$pid" || status=$?
  kill "$watcher" > /dev/null 2>&1
  if [ "$status" -eq 143 ]; then
    echo "$1 timed out after $TIMEOUT_SECONDS s" >&2
  fi
  return "$status"
}

meta_update() {
  local source=$1 message=${2:-}
  local meta="$DATA/meta.json"
  local tmp="$DATA/.meta.json.tmp"
  local now
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  [ -s "$meta" ] || echo '{"sources":{}}' > "$meta"
  if [ -z "$message" ]; then
    jq --arg source "$source" --arg now "$now" \
      '.sources[$source] = {lastSuccess: $now, lastError: null}' "$meta" > "$tmp"
  else
    jq --arg source "$source" --arg now "$now" --arg message "$message" \
      '.sources[$source] = {lastSuccess: (.sources[$source].lastSuccess // null), lastError: {at: $now, message: $message}}' \
      "$meta" > "$tmp"
  fi && mv "$tmp" "$DATA/meta.json" || log "cannot update meta.json for $source"
}

run_source() {
  local name=$1 file=$2 fetch=$3
  shift 3
  local tmp="$DATA/.$file.tmp"
  local err="$DATA/.$name.err"
  local status=0
  (set -euo pipefail && "$fetch" "$@") > "$tmp" 2> "$err" || status=$?
  if [ "$status" -eq 0 ]; then
    mv "$tmp" "$DATA/$file"
    meta_update "$name"
  else
    local message
    message=$(tail -n 1 "$err")
    [ -n "$message" ] || message=$(tr -s ' \n' ' ' < "$tmp" | cut -c 1-200)
    [ -n "$message" ] || message="failed with exit code $status"
    log "$name failed: $message"
    rm -f "$tmp"
    meta_update "$name" "$message"
  fi
  rm -f "$err"
}

fetch_review() {
  local query words
  query=$(jq -r '.review.query // empty' "$CONFIG")
  if [ -z "$query" ]; then
    with_timeout gh search prs --review-requested=@me --state=open --limit 100 --json url
    return
  fi
  # gh treats one argument with spaces as a phrase, so the query goes in as separate words.
  read -r -a words <<< "$query"
  with_timeout gh search prs --limit 100 --json url -- "${words[@]}"
}

fetch_github() {
  local query body
  local status=0
  query=$(jq -r '
    [.projects[].repos // [] | .[]] | unique | to_entries
    | map("r\(.key): repository(owner: \(.value | split("/")[0] | @json), name: \(.value | split("/")[1] | @json)) {"
        + " nameWithOwner defaultBranchRef { name }"
        + " refs(refPrefix: \"refs/tags/\", first: 100, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) { nodes { name } }"
        + " pullRequests(states: OPEN) { totalCount }"
        + " vulnerabilityAlerts(states: [OPEN], first: 100) { totalCount nodes { securityVulnerability { severity } } } }")
    | "query { \(join(" ")) }"' "$CONFIG")
  body=$(with_timeout gh api graphql -f query="$query") || status=$?
  # gh exits 1 when one repo block fails, but the body still holds the other repos.
  if [ "$status" -ne 0 ] && ! printf '%s' "$body" | jq -e '.data != null' > /dev/null 2>&1; then
    return "$status"
  fi
  printf '%s\n' "$body"
}

fetch_builds() {
  local repo
  for repo in "$@"; do
    with_timeout gh api "repos/$repo/actions/runs?per_page=100" \
      | jq --arg repo "$repo" \
        '{($repo): [.workflow_runs[] | {name, workflow_id, head_branch, event, status, conclusion, html_url, created_at}]}'
  done | jq -s 'add // {}'
}

fetch_jira() {
  local body
  # twg ends its stderr with a feedback hint, so the error message must come from the JSON on stdout.
  body=$(with_timeout twg jira workitem query --jql "$1" --fields key --limit 100 --output json) || {
    printf '%s' "$body" | jq -r '.error.message // empty' >&2
    return 1
  }
  printf '%s' "$body" \
    | jq '{site: .request.site, jql: .request.jql, keys: [.data.issues[].key], hasNextPage: (.pageInfo.hasNextPage // false)}'
}

fetch_sentry() {
  local org=$1
  shift
  local slug
  local slugs=()
  for slug in "$@"; do
    slugs+=(-f "projectSlug=$slug")
  done
  with_timeout sentry api "organizations/$org/events-timeseries/" \
    -f dataset=errors -f 'yAxis=count()' -f statsPeriod=25h -f interval=10m "${slugs[@]}"
}

fetch_sentry_project() {
  with_timeout sentry api "projects/$1/$2/"
}

fetch_catalog_github() {
  with_timeout gh api 'user/repos?per_page=100&affiliation=owner,organization_member' --paginate --slurp \
    | jq '[.[][] | select(.archived | not) | .full_name] | sort'
}

fetch_catalog_sentry() {
  local org orgs
  orgs=$(with_timeout sentry org list --json --limit "$CATALOG_LIMIT" | jq -r '.[].slug')
  for org in $orgs; do
    with_timeout sentry project list "$org/" --json --limit "$CATALOG_LIMIT" \
      | jq --arg org "$org" '[.data[] | "\($org)/\(.slug)"]'
  done | jq -s 'add // [] | sort'
}

catalog_fresh() {
  [ -f "$DATA/$1" ] && [ $(($(date +%s) - $(stat -f %m "$DATA/$1"))) -lt "$CATALOG_MAX_AGE_SECONDS" ]
}

repo_projects() {
  jq -r '.projects[] | select((.repos // []) | length > 0) | [.name, (.repos | join(" "))] | @tsv' "$CONFIG"
}

jira_projects() {
  jq -r '.projects[] | select((.jira // "") != "")
    | [.name, if (.jira | test("^[A-Z][A-Z0-9_]*([ ,]+[A-Z][A-Z0-9_]*)*$"))
        then "project in (\([.jira | scan("[A-Z][A-Z0-9_]*")] | join(", "))) AND assignee = currentUser() AND statusCategory != Done"
        else .jira end] | @tsv' "$CONFIG"
}

sentry_projects() {
  jq -r '.projects[] | select((.sentry // []) | length > 0)
    | [.name, (.sentry[0] | split("/")[0]), (.sentry | map(split("/")[1]) | join(" "))] | @tsv' "$CONFIG"
}

main() {
  # The extension starts a run when the screen unlocks.
  [[ $(/usr/sbin/ioreg -n Root -d1) == *'"IOConsoleLocked" = Yes'* ]] && exit 0

  for tool in gh jq sentry twg; do
    command -v "$tool" > /dev/null || log "$tool is not on PATH ($PATH)"
  done

  if [ ! -f "$CONFIG" ]; then
    log "config file $CONFIG is missing"
    exit 1
  fi

  mkdir -p "$DATA"
  run_source review review.json fetch_review
  run_source github github.json fetch_github

  while IFS=$'\t' read -r name repo_words <&3; do
    read -r -a repos <<< "$repo_words"
    run_source "builds-$name" "builds-$name.json" fetch_builds "${repos[@]}"
  done 3< <(repo_projects)

  while IFS=$'\t' read -r name jql <&3; do
    run_source "jira-$name" "jira-$name.json" fetch_jira "$jql"
  done 3< <(jira_projects)

  while IFS=$'\t' read -r name org slug_words <&3; do
    read -r -a slugs <<< "$slug_words"
    run_source "sentry-$name" "sentry-$name.json" fetch_sentry "$org" "${slugs[@]}"
    for slug in "${slugs[@]}"; do
      file="sentry-project-$org-$slug.json"
      if [ ! -f "$DATA/$file" ]; then
        run_source "sentry-project-$org-$slug" "$file" fetch_sentry_project "$org" "$slug"
      fi
    done
  done 3< <(sentry_projects)

  catalog_fresh catalog-github.json || run_source catalog-github catalog-github.json fetch_catalog_github
  catalog_fresh catalog-sentry.json || run_source catalog-sentry catalog-sentry.json fetch_catalog_sentry
}

# A pipe and not a process substitution: launchd stops the leftover processes of the job when the script ends.
main 2>&1 | stamp
