#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# This host-side worker is deliberately separate from the API container. The
# API can enqueue a fixed promotion request in app_settings; only this
# allowlisted script has access to Docker and may replace the formal frontend.
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

LOCK_DIR="${STA_PREVIEW_PROMOTION_LOCK_DIR:-/home/sta/.local/state}"
install -d -m 0700 -- "$LOCK_DIR"
LOCK_FILE="$LOCK_DIR/sta-preview-frontend-promotion.lock"
exec 9>"$LOCK_FILE"
flock -n 9 || exit 0

PROJECT="sta-backend"
DB_SERVICE="postgres"
FRONTEND_SERVICE="frontend"
PROMOTION_OVERRIDE_NAME="frontend-preview-promotion.override.yml"
JOB_ID=""
CANDIDATE_NAME=""
CANDIDATE_OVERRIDE=""
TEMP_OVERRIDE=""
STATIC_OVERRIDE=""
OLD_STATIC_BACKUP=""
OLD_STATIC_PRESENT=0
OVERRIDE_INSTALLED=0
SWAP_STARTED=0
FINALIZATION_STARTED=0
ROLLBACK_TAG=""
IMAGE_TAG=""
FAILURE_REASON="發布工作失敗；請查看主機發布紀錄。"
DEPLOY_DIR=""
COMPOSE_BASE_ARGS=()
COMPOSE_ARGS=()

log() {
    local message="$*"
    printf '%s\n' "$message"
    logger -t sta-preview-frontend-promotion -- "$message" 2>/dev/null || true
}

service_container() {
    local service="$1"
    local ids=()
    mapfile -t ids < <(docker ps --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$service" --format '{{.ID}}')
    if (( ${#ids[@]} != 1 )); then
        return 1
    fi
    docker inspect -f '{{.Name}}' "${ids[0]}" | sed 's#^/##'
}

db_query() {
    local sql="$1"
    local container
    container="$(service_container "$DB_SERVICE")" || return 1
    docker exec -i "$container" sh -c 'exec psql -XAtq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<<"$sql"
}

load_compose_metadata() {
    local frontend_container project working_dir config_files
    frontend_container="$(service_container "$FRONTEND_SERVICE")" || {
        log "找不到唯一的正式 frontend 容器。"
        return 1
    }
    project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$frontend_container")"
    working_dir="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$frontend_container")"
    config_files="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$frontend_container")"
    if [[ "$project" != "$PROJECT" || "$working_dir" != /home/sta/*/backend/deploy || ! -d "$working_dir" || ! -f "$working_dir/.env" ]]; then
        log "正式 frontend 的 Compose 專案目錄不符合預期。"
        return 1
    fi
    DEPLOY_DIR="$working_dir"
    STATIC_OVERRIDE="$DEPLOY_DIR/$PROMOTION_OVERRIDE_NAME"

    local file
    local -a files=()
    IFS=',' read -r -a files <<<"$config_files"
    for file in "${files[@]}"; do
        [[ -n "$file" ]] || continue
        [[ "$file" == /* ]] || file="$DEPLOY_DIR/$file"
        [[ -f "$file" ]] || {
            log "Compose 設定檔不存在：$file"
            return 1
        }
        file="$(realpath "$file")"
        [[ "$file" == "$STATIC_OVERRIDE" ]] && continue
        [[ "$file" == "$DEPLOY_DIR/"* ]] || {
            log "Compose 設定檔超出正式 release 目錄。"
            return 1
        }
        COMPOSE_BASE_ARGS+=(-f "$file")
    done
    (( ${#COMPOSE_BASE_ARGS[@]} > 0 )) || {
        log "正式 frontend 沒有可用的 Compose 設定檔。"
        return 1
    }
}

compose() {
    local -a args=(--project-name "$PROJECT" --env-file "$DEPLOY_DIR/.env" "${COMPOSE_ARGS[@]}")
    (cd "$DEPLOY_DIR" && docker compose "${args[@]}" "$@")
}

source_fingerprint() {
    local root="$1"
    find "$root" -type d \( -name node_modules -o -name .next -o -name .git -o -name .turbo \) -prune -o \
        -type f ! -name '.env' ! -name '.env.*' -print0 \
        | sort -z \
        | while IFS= read -r -d '' file; do
            printf '%s  %s\n' "$(sha256sum "$file" | awk '{print $1}')" "${file#"$root"/}"
        done \
        | sha256sum \
        | awk '{print $1}'
}

write_job_status() {
    local status="$1"
    local error_text="${2:-}"
    local escaped_error
    escaped_error="${error_text//\'/\'\'}"
    db_query "
        UPDATE app_settings
        SET value = jsonb_set(
            jsonb_set(
                jsonb_set(value::jsonb, '{status}', to_jsonb('$status'::text)),
                '{completed_at}', to_jsonb(now()::text)
            ),
            '{error}', to_jsonb('$escaped_error'::text)
        )::text,
        updated_at = CURRENT_TIMESTAMP
        WHERE key = 'preview_frontend_promotion'
          AND value::jsonb->>'id' = '$JOB_ID'
          AND value::jsonb->>'status' IN ('queued', 'running');
    " >/dev/null
}

rollback_formal_frontend() {
    local rollback_ok=1
    log "正式 frontend 健康檢查未通過，正在回復原設定。"
    if (( OLD_STATIC_PRESENT )); then
        cp -p "$OLD_STATIC_BACKUP" "$STATIC_OVERRIDE"
    else
        rm -f "$STATIC_OVERRIDE"
    fi
    COMPOSE_ARGS=("${COMPOSE_BASE_ARGS[@]}")
    if (( OLD_STATIC_PRESENT )); then
        COMPOSE_ARGS+=(-f "$STATIC_OVERRIDE")
    fi
    if ! compose up -d --no-deps --no-build --force-recreate "$FRONTEND_SERVICE"; then
        rollback_ok=0
    else
        local old_container
        old_container="$(service_container "$FRONTEND_SERVICE" || true)"
        if [[ -z "$old_container" ]] || ! wait_healthy "$old_container" 180; then
            rollback_ok=0
        fi
    fi
    if (( rollback_ok )); then
        log "原正式 frontend 已回復並通過健康檢查。"
    else
        log "正式 frontend 自動回復未能通過健康檢查；請查看主機日誌。"
    fi
    return $(( ! rollback_ok ))
}

wait_healthy() {
    local container="$1"
    local timeout_seconds="$2"
    local elapsed=0
    while (( elapsed < timeout_seconds )); do
        local state status
        state="$(docker inspect -f '{{.State.Status}}' "$container" 2>/dev/null || true)"
        status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container" 2>/dev/null || true)"
        if [[ "$state" != running ]]; then
            return 1
        fi
        if [[ "$status" == healthy ]]; then
            return 0
        fi
        if [[ "$status" == unhealthy || "$status" == none ]]; then
            return 1
        fi
        sleep 5
        elapsed=$((elapsed + 5))
    done
    return 1
}

cleanup() {
    local exit_code=$?
    local rollback_attempted=0
    local rollback_succeeded=0
    trap - EXIT
    if [[ -n "$CANDIDATE_NAME" ]]; then
        docker rm -f "$CANDIDATE_NAME" >/dev/null 2>&1 || true
    fi
    if [[ -n "$CANDIDATE_OVERRIDE" ]]; then
        rm -f "$CANDIDATE_OVERRIDE"
    fi
    if [[ -n "$TEMP_OVERRIDE" ]]; then
        rm -f "$TEMP_OVERRIDE"
    fi
    if [[ $exit_code -ne 0 && -n "$JOB_ID" ]]; then
        if (( SWAP_STARTED )); then
            rollback_attempted=1
            if rollback_formal_frontend; then
                rollback_succeeded=1
            fi
        fi
        if (( FINALIZATION_STARTED )); then
            FAILURE_REASON="正式 frontend 已通過健康檢查，但發布狀態交易結果未確認；請檢查主機發布紀錄。"
            log "發布工作 $JOB_ID 在更新完成狀態時遇到錯誤；閘門狀態以資料庫交易結果為準。"
        else
            FAILURE_REASON="$FAILURE_REASON 特.tw 維護模式維持開啟。"
            log "發布工作 $JOB_ID 失敗；$FAILURE_REASON"
        fi
        write_job_status failed "$FAILURE_REASON" || true
        if [[ -n "$OLD_STATIC_BACKUP" && -f "$OLD_STATIC_BACKUP" ]]; then
            if (( OVERRIDE_INSTALLED && (!rollback_attempted || !rollback_succeeded) )); then
                log "保留舊 Compose override 備份：$OLD_STATIC_BACKUP"
            else
                rm -f "$OLD_STATIC_BACKUP"
            fi
        fi
    fi
    exit "$exit_code"
}
trap cleanup EXIT

PENDING_JOB="$(db_query "
    SELECT value::jsonb->>'id'
    FROM app_settings
    WHERE key = 'preview_frontend_promotion'
      AND value::jsonb->>'status' IN ('queued', 'running')
    LIMIT 1;
" 2>/dev/null || true)"
JOB_ID="${PENDING_JOB//$'\n'/}"
[[ "$JOB_ID" =~ ^[0-9a-fA-F-]{36}$ ]] || exit 0

load_compose_metadata
SOURCE_DIR="${DEPLOY_DIR%/backend/deploy}/dev_frontend"
if [[ "$SOURCE_DIR" == "$DEPLOY_DIR" || ! -d "$SOURCE_DIR" ]]; then
    FAILURE_REASON="找不到目前正式 release 的 dev_frontend 來源目錄。"
    log "找不到目前 release 的 dev_frontend 來源目錄。"
    exit 1
fi
SOURCE_SHA256="$(source_fingerprint "$SOURCE_DIR")"
[[ "$SOURCE_SHA256" =~ ^[0-9a-f]{64}$ ]] || {
    FAILURE_REASON="無法計算 dev_frontend 來源指紋。"
    log "無法計算 dev_frontend 來源指紋。"
    exit 1
}

CLAIMED_JOB="$(db_query "
    UPDATE app_settings
    SET value = jsonb_set(
        jsonb_set(
            jsonb_set(value::jsonb, '{status}', to_jsonb('running'::text)),
            '{started_at}', COALESCE(value::jsonb->'started_at', to_jsonb(now()::text))
        ),
        '{source_sha256}', to_jsonb('$SOURCE_SHA256'::text)
    )::text,
    updated_at = CURRENT_TIMESTAMP
    WHERE key = 'preview_frontend_promotion'
      AND value::jsonb->>'id' = '$JOB_ID'
      AND value::jsonb->>'status' IN ('queued', 'running')
    RETURNING value::jsonb->>'id';
")"
[[ "$CLAIMED_JOB" == "$JOB_ID" ]] || exit 0
log "開始發布開發前端，來源 SHA-256：$SOURCE_SHA256"

IMAGE_TAG="sta-frontend:preview-promotion-$JOB_ID"
CANDIDATE_NAME="sta-frontend-candidate-${JOB_ID//-/}"
CANDIDATE_OVERRIDE="$DEPLOY_DIR/.preview-promotion-${JOB_ID}.override.yml"
TEMP_OVERRIDE="$STATIC_OVERRIDE.tmp-$JOB_ID"
OLD_STATIC_BACKUP="$STATIC_OVERRIDE.backup-$JOB_ID"
if [[ -f "$STATIC_OVERRIDE" ]]; then
    cp -p "$STATIC_OVERRIDE" "$OLD_STATIC_BACKUP"
    OLD_STATIC_PRESENT=1
fi

cat >"$CANDIDATE_OVERRIDE" <<EOF
services:
  frontend:
    image: $IMAGE_TAG
    build:
      args:
        FRONTEND_DIR: dev_frontend
        NEXT_PUBLIC_STA_PREVIEW_MODE: "false"
        STA_FRONTEND_SOURCE_SHA256: $SOURCE_SHA256
EOF

COMPOSE_ARGS=("${COMPOSE_BASE_ARGS[@]}" -f "$CANDIDATE_OVERRIDE")
FAILURE_REASON="正式主機無法建置 dev_frontend；維護模式會保持開啟。"
compose build "$FRONTEND_SERVICE"
BUILT_SOURCE_SHA256="$(source_fingerprint "$SOURCE_DIR")"
if [[ "$BUILT_SOURCE_SHA256" != "$SOURCE_SHA256" ]]; then
    FAILURE_REASON="建置期間 dev_frontend 來源有變動，取消發布以免版本指紋不符。"
    log "建置期間 dev_frontend 來源有變動，取消發布以免版本指紋不符。"
    exit 1
fi
FAILURE_REASON="候選 frontend 未通過健康檢查；正式版維持原狀。"
compose run -d --no-deps --name "$CANDIDATE_NAME" "$FRONTEND_SERVICE" >/dev/null
if ! wait_healthy "$CANDIDATE_NAME" 300; then
    FAILURE_REASON="候選 frontend 未通過健康檢查；正式版維持原狀。"
    log "候選 frontend 未通過健康檢查。"
    exit 1
fi
docker rm "$CANDIDATE_NAME" >/dev/null
CANDIDATE_NAME=""

ACTIVE_FRONTEND="$(service_container "$FRONTEND_SERVICE")"
OLD_IMAGE_ID="$(docker inspect -f '{{.Image}}' "$ACTIVE_FRONTEND")"
ROLLBACK_TAG="sta-frontend:preview-rollback-$JOB_ID"
docker image tag "$OLD_IMAGE_ID" "$ROLLBACK_TAG"

cat >"$TEMP_OVERRIDE" <<EOF
services:
  frontend:
    image: $IMAGE_TAG
    build:
      args:
        FRONTEND_DIR: dev_frontend
        NEXT_PUBLIC_STA_PREVIEW_MODE: "false"
        STA_FRONTEND_SOURCE_SHA256: $SOURCE_SHA256
EOF
OVERRIDE_INSTALLED=1
mv "$TEMP_OVERRIDE" "$STATIC_OVERRIDE"
TEMP_OVERRIDE=""

COMPOSE_ARGS=("${COMPOSE_BASE_ARGS[@]}" -f "$STATIC_OVERRIDE")
SWAP_STARTED=1
FAILURE_REASON="正式 frontend 切換後未通過健康檢查；系統正在回復原版。"
compose up -d --no-deps --no-build --force-recreate "$FRONTEND_SERVICE"
ACTIVE_FRONTEND="$(service_container "$FRONTEND_SERVICE")"
if ! wait_healthy "$ACTIVE_FRONTEND" 180; then
    FAILURE_REASON="正式 frontend 切換後未通過健康檢查；系統正在回復原版。"
    log "切換後的正式 frontend 未通過健康檢查。"
    exit 1
fi
SWAP_STARTED=0

FINALIZATION_STARTED=1
FAILURE_REASON="正式 frontend 已健康，但資料庫未確認發布完成；特.tw 閘門狀態需檢查。"
db_query "
    BEGIN;
    DO \$\$
    DECLARE current_job jsonb;
    BEGIN
        SELECT value::jsonb INTO current_job
        FROM app_settings
        WHERE key = 'preview_frontend_promotion'
        FOR UPDATE;
        IF current_job IS NULL OR current_job->>'id' <> '$JOB_ID' OR current_job->>'status' <> 'running' THEN
            RAISE EXCEPTION 'preview promotion state changed during deployment';
        END IF;
        UPDATE app_settings
        SET value = 'false', updated_at = CURRENT_TIMESTAMP,
            updated_by = NULLIF(current_job->>'requested_by', '')::uuid
        WHERE key = 'preview_maintenance_mode';
        UPDATE app_settings
        SET value = jsonb_set(
            jsonb_set(
                jsonb_set(value::jsonb, '{status}', to_jsonb('succeeded'::text)),
                '{completed_at}', to_jsonb(now()::text)
            ),
            '{error}', to_jsonb(''::text)
        )::text,
        updated_at = CURRENT_TIMESTAMP
        WHERE key = 'preview_frontend_promotion'
          AND value::jsonb->>'id' = '$JOB_ID';
        INSERT INTO audit_log (actor_account_id, action, entity_type, entity_key, after_data, reason)
        VALUES (
            NULLIF(current_job->>'requested_by', '')::uuid,
            'update', 'app_setting', 'preview_maintenance_mode',
            jsonb_build_object('value', false, 'promotion_id', '$JOB_ID', 'source_sha256', '$SOURCE_SHA256'),
            'preview frontend promotion completed'
        );
    END
    \$\$;
    COMMIT;
" >/dev/null

FINALIZATION_STARTED=0
log "開發版已發布；正式 frontend 健康，特.tw 維護閘門已解除。"
exit 0
