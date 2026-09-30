#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /runner
if [[ ! -x bin/Runner.Listener ]]; then cp -a /opt/runner-template/. /runner/; fi
if [[ ! -f .runner ]]; then
  ./config.sh --unattended --url "https://github.com/ncku-hsulab/$RUNNER_REPO" \
    --token "$(cat /run/secrets/registration-token)" --name "$RUNNER_REPO-nas-46" \
    --labels hsulab-nas-deploy --work /runner/_work
fi
exec ./run.sh
