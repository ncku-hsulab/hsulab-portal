#!/usr/bin/env bash
set -euo pipefail
repo=ncku-hsulab/hsulab-portal
# How long to wait for CI on the commit, and how often to look.
ci_timeout=${RELEASE_CI_TIMEOUT:-1800}
ci_interval=${RELEASE_CI_INTERVAL:-15}

# Prints "<status>|<conclusion>|<url>" of the newest CI run for a commit, or nothing yet.
# Looked up by SHA alone: adding --branch makes GitHub return [] for some commits.
ci_run() {
  gh run list --repo "$repo" --commit "$1" --limit 20 \
    --json headSha,workflowName,status,conclusion,url \
    --jq "[.[] | select(.headSha == \"$1\" and .workflowName == \"CI\")][0]
      | select(. != null) | \"\(.status)|\(.conclusion)|\(.url)\""
}

# Waits until CI for the commit passes; fails when it fails or does not finish in time.
wait_for_ci() {
  local commit=$1 deadline=$((SECONDS + ci_timeout)) run state conclusion url
  while :; do
    # A failed lookup (e.g. the network) counts as "not yet" until the deadline.
    run=$(ci_run "$commit") || { echo "Could not reach GitHub; retrying." >&2; run=""; }
    IFS="|" read -r state conclusion url <<<"$run" || true
    if [[ $state == completed ]]; then
      [[ $conclusion == success ]] && { echo "CI passed for $commit ($url)"; return 0; }
      echo "CI for $commit finished with \"$conclusion\": $url" >&2
      return 1
    fi
    if ((SECONDS >= deadline)); then
      if [[ -n $run ]]; then
        echo "CI for $commit is still \"$state\" after ${ci_timeout}s: $url" >&2
      else
        echo "No CI run found for $commit after ${ci_timeout}s; check that it was pushed to main." >&2
      fi
      return 1
    fi
    echo "Waiting for CI on $commit (${state:-not started})…"
    sleep "$ci_interval"
  done
}

main() {
  cd "$(dirname "$0")"
  local version=${1:-}
  if [[ ! "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || (($# > 2)) || [[ ${2:-} != "" && ${2:-} != "--dry-run" ]]; then
    echo "Usage: ./release.sh v1.2.3 [--dry-run]" >&2
    exit 2
  fi
  [[ -z $(git status --porcelain) ]] || { echo "Commit all changes before releasing." >&2; exit 1; }
  [[ $(git remote get-url origin) =~ ${repo}(\.git)?$ ]] || { echo "Unexpected origin." >&2; exit 1; }
  git fetch origin main --tags
  git merge-base --is-ancestor HEAD origin/main || { echo "Push this commit to origin/main first." >&2; exit 1; }
  ! git rev-parse --verify "refs/tags/$version" >/dev/null 2>&1 || { echo "Version already exists." >&2; exit 1; }
  local commit
  commit=$(git rev-parse HEAD)
  # Reuse the main push CI for this exact commit; Actions builds release artifacts.
  wait_for_ci "$commit" || exit 1
  [[ -z $(git status --porcelain) && $(git rev-parse HEAD) == "$commit" ]] || { echo "The checkout changed while checking CI; retry the release." >&2; exit 1; }
  if [[ ${2:-} == "--dry-run" ]]; then
    echo "Ready to publish $version at $commit (GitHub CI passed)"
    exit 0
  fi
  git tag -a "$version" "$commit" -m "Release $version"
  git push origin "refs/tags/$version"
  # If publication is interrupted, retry only: gh release create <version> --verify-tag --generate-notes
  gh release create "$version" --repo "$repo" --verify-tag --generate-notes
  echo "Release published; follow Actions for image build and production deployment."
  agent_notice "$version"
}

# The gateway agent image is pinned in hsulab-infra, not deployed by the Portal receiver. A new agent
# reads what the previous Portal sends too, so bump it right after this release's image is built.
agent_notice() {
  local previous
  previous=$(git describe --tags --abbrev=0 "$1^" 2>/dev/null) || return 0
  if ! git diff --quiet "$previous" "$1" -- apps/api/gateway-agent-minimum.json; then
    cat >&2 <<NOTICE

$1 needs a newer gateway agent. The receiver holds it (before backup or migration) until every
online agent runs the release in apps/api/gateway-agent-minimum.json: set the agent image in hsulab-infra
clusters/lab/infrastructure/public-ingress/apps-gateway/gateway-resources.yaml to the $1 API image
first (ghcr.io/ncku-hsulab/hsulab-portal:$1 by digest), push, and reconcile Flux. The held release
then goes through on the next poll; Portal notifies administrators while it waits.
NOTICE
    return 0
  fi
  git diff --quiet "$previous" "$1" -- apps/api/src/features/app-routes/ apps/api/src/features/gateway-guests/ && return 0
  cat >&2 <<NOTICE

Gateway agent code changed since $previous. Once the receiver deploys $1, set the agent image in
hsulab-infra clusters/lab/infrastructure/public-ingress/apps-gateway/gateway-resources.yaml to the
deployed Portal API image (kubectl -n hsulab-production get deploy portal), push, and reconcile Flux.
An agent older than gateway-agent-minimum.json would hold the release instead (deploy/k8s/README.md).
NOTICE
}

# Sourcing the script only defines the functions (to check the CI lookup without releasing).
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
