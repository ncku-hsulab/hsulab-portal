#!/usr/bin/env bash
set -euo pipefail
mode=${1:-daily}
[[ $mode == hourly || $mode == daily ]] || exit 2
k=(kubectl -n hsulab-production)
job="backup-$mode-manual-$(date -u +%Y%m%d%H%M%S)"
# Same template as the CronJob, but not owned by it: the controller warns
# (UnexpectedJob) about owned Jobs it did not schedule itself.
"${k[@]}" get cronjob "hsulab-backup-$mode" -o json \
 | jq --arg job "$job" --arg mode "$mode" '{apiVersion:"batch/v1",kind:"Job",metadata:{name:$job,namespace:"hsulab-production",labels:{app:("hsulab-backup-"+$mode)},annotations:{"cronjob.kubernetes.io/instantiate":"manual"}},spec:.spec.jobTemplate.spec}' \
 | "${k[@]}" create -f -
# Detect failure without waiting an hour for a completion condition that will
# never appear. Jobs never retry a failed transfer or schema operation.
for ((attempt=0; attempt<750; attempt++)); do
 state=$("${k[@]}" get job "$job" -o json)
 if jq -e '.status.succeeded == 1' <<< "$state" >/dev/null; then
  "${k[@]}" logs "job/$job"
  exit 0
 fi
 if jq -e 'any(.status.conditions[]?; .type=="Failed" and .status=="True")' <<< "$state" >/dev/null; then
  "${k[@]}" logs "job/$job" >&2 || true
  echo "Backup Job failed: $job" >&2
  exit 1
 fi
 sleep 5
done
echo "Backup Job deadline exceeded: $job" >&2
exit 1
