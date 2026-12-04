#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/opt/hsulab
exec 7>"$root/poll-release.lock"
flock -n 7 || exit 0
k=(kubectl -n hsulab-production)
# Flux preserves runtime acknowledgements owned by this documented field manager.
ack=("${k[@]}" annotate --field-manager=flux-client-side-apply)
for repo in hsulab-web hsulab-portal hsulab-connect; do
 request=$("${k[@]}" get configmap "$repo-release" --ignore-not-found -o json)
 [[ -n $request ]] || continue
 if ! jq -e --arg repo "$repo" '.data | .repo == $repo and
   (.version | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$")) and
   (.image | test("^ghcr.io/ncku-hsulab/" + $repo + "@sha256:[a-f0-9]{64}$")) and
   (.actor | test("^[a-zA-Z0-9-]{1,39}$")) and
   (.releaseID | test("^[a-f0-9]{64}$")) and
   (.revision | test("^[a-f0-9]{40}$")) and
   (if $repo == "hsulab-web" or $repo == "hsulab-connect" then .dashboard == "" else
     (.dashboard | test("^ghcr.io/ncku-hsulab/hsulab-portal-dashboard@sha256:[a-f0-9]{64}$")) end)' <<< "$request" >/dev/null; then
  echo "Rejected invalid release metadata: $repo" >&2
  continue
 fi
 version=$(jq -r .data.version <<< "$request")
 image=$(jq -r .data.image <<< "$request")
 dashboard=$(jq -r .data.dashboard <<< "$request")
 actor=$(jq -r .data.actor <<< "$request")
 id=$(printf '%s\n' "$version" "$image" "$dashboard" | sha256sum | cut -d ' ' -f 1)
 [[ $id == "$(jq -r .data.releaseID <<< "$request")" ]] || { echo "Release checksum mismatch: $repo" >&2; continue; }
 attempt="$root/state/$repo-flux-attempt"
 # A completed receiver checkpoint makes repeated reconciliations a no-op.
 if [[ -f $root/state/$repo.json ]] && jq -e --arg v "$version" --arg i "$image" --arg d "$dashboard" '.version==$v and .image==$i and .dashboard==$d' "$root/state/$repo.json" >/dev/null; then
  "${ack[@]}" configmap "$repo-release" delivery.hsulab.net/failed- >/dev/null
  "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/deployed=$id" --overwrite >/dev/null
  continue
 fi
 # ponytail: one global receiver serializes both projects. Do not replay a
 # failed/interrupted attempt; an operator must review migration state first.
 if [[ -f $attempt && $(cat "$attempt") == "$id" ]]; then
  "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/failed=$id" --overwrite >/dev/null
  continue
 fi
 printf '%s\n' "$id" > "$attempt.next"
 mv "$attempt.next" "$attempt"
 "${ack[@]}" configmap "$repo-release" delivery.hsulab.net/failed- >/dev/null
 "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/started=$id" --overwrite >/dev/null
 status=0
 printf '%s\n' "$version" "$image" "$dashboard" "$actor" local-flux |
   "$root/bin/receive-release.sh" "$repo" || status=$?
 if ((status == 0)); then
  "${ack[@]}" configmap "$repo-release" delivery.hsulab.net/failed- delivery.hsulab.net/held- >/dev/null
  "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/deployed=$id" --overwrite >/dev/null
 elif ((status == 75)); then
  # Held before any change (an outdated gateway agent): safe to try again next minute.
  rm -f "$attempt"
  "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/held=$id" --overwrite >/dev/null
  echo "Release held until the gateway agent is updated: $repo $version" >&2
 else
  "${ack[@]}" configmap "$repo-release" "delivery.hsulab.net/failed=$id" --overwrite >/dev/null
  echo "Release requires operator review: $repo $version" >&2
 fi
done
