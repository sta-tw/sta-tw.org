#!/usr/bin/env bash
# Run on the mail host as the account that manages the STA containers.
set -euo pipefail
umask 077

: "${STA_ACTIVATION_BOUNCE_ALERT_EMAIL:?Set the activation bounce alert recipient}"
state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/sta-activation-bounce"
mkdir -p "$state_dir"
exec 9>"$state_dir/run.lock"
flock -n 9 || exit 0

docker exec sta-backend-postfix-1 cat /var/log/postfix.log |
    docker exec -i -e STA_ACTIVATION_BOUNCE_ALERT_EMAIL \
        sta-backend-notification-worker-1 notification-worker activation-bounce-alerts
touch "$state_dir/last-success"
