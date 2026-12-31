#!/usr/bin/env bash
#
# switch-version.sh -- put the images already built (kiraroom-<service>:local)
# to work without KiraRoom going quiet. Run on the VPS, after the build:
#
#   ops/deploy/switch-version.sh backend frontend
#
# For each service, in that order:
#   1. A second instance of the NEW version starts next to the old one
#      (kiraroom-<service>-relief). If it does not come up healthy it is
#      removed and nothing has changed: the old version never stopped.
#   2. Once Traefik sends it requests, the old one is drained: it turns
#      unhealthy (/tmp/draining, see its healthcheck), Traefik stops sending to
#      it, it finishes what it has in hand (common/graceful-shutdown.ts) and
#      the usual container is replaced.
#   3. When the new usual container is healthy and in Traefik, the relief one
#      is drained and goes away.
#
# The relief backend runs no scheduled jobs (RELIEF_INSTANCE), so nothing is
# sent twice while there are two.
#
# It refuses, before touching anything, when two versions cannot live together:
#   - the Traefik labels change (Traefik drops a router defined in two ways);
#   - a new migration removes or renames something the old version still uses.
# Then: --with-cut replaces the container the old way (some 15-25 s without
# answering). For a migration that was read and is fine: --migrations-reviewed.
#
# Exit codes: 0 done; 1 refused or failed (the last lines say what is serving).

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/kiraroom}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-.env}"
PROJECT="${PROJECT:-kiraroom}"
TRAEFIK="${TRAEFIK_CONTAINER:-root-traefik-1}"
HEALTH_TIMEOUT_S="${HEALTH_TIMEOUT_S:-180}"
MIN_FREE_MB="${MIN_FREE_MB:-1000}"

WITH_CUT=0
MIGRATIONS_REVIEWED=0
SERVICES=()
for arg in "$@"; do
  case "$arg" in
    --with-cut) WITH_CUT=1 ;;
    --migrations-reviewed) MIGRATIONS_REVIEWED=1 ;;
    backend | frontend) SERVICES+=("$arg") ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done
[[ ${#SERVICES[@]} -gt 0 ]] || { echo "Usage: $0 [--with-cut] [--migrations-reviewed] backend|frontend ..." >&2; exit 1; }

cd "$APP_DIR"

log() { echo "[switch $(date -u +%H:%M:%SZ)] $*"; }
fail() { log "STOPPED: $*"; exit 1; }
# Input from /dev/null: this is often run through ssh, and compose would eat it.
compose() { docker compose -p "$PROJECT" -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@" </dev/null; }
health() { # container: healthy, starting, unhealthy, stopped or missing
  local h
  h=$(docker inspect -f '{{if .State.Running}}{{.State.Health.Status}}{{else}}stopped{{end}}' "$1" 2>/dev/null) || h=missing
  echo "$h"
}
main_of() { echo "kiraroom-$1-prod"; }
relief_of() { echo "kiraroom-$1-relief"; }
traefik_service() { [[ "$1" == backend ]] && echo kiraroom-api || echo kiraroom-app; }

wait_healthy() { # container
  local h
  for ((i = 0; i < HEALTH_TIMEOUT_S; i++)); do
    h=$(health "$1")
    [[ "$h" == healthy ]] && return 0
    [[ "$h" == stopped || "$h" == missing ]] && return 1
    sleep 1
  done
  return 1
}

# The addresses Traefik sends this service's requests to.
servers() { # service
  docker exec "$TRAEFIK" wget -qO- "http://localhost:8080/api/http/services/$(traefik_service "$1")@docker" </dev/null 2>/dev/null |
    jq -r '.loadBalancer.servers[]?.url'
}

wait_in_traefik() { # service container in|out
  local net ip now is
  net=$(docker inspect -f '{{index .Config.Labels "traefik.docker.network"}}' "$2")
  ip=$(docker inspect "$2" | jq -r --arg n "$net" '.[0].NetworkSettings.Networks[$n].IPAddress')
  for ((i = 0; i < 100; i++)); do
    if now=$(servers "$1"); then
      is=out
      [[ "$now" == *"//$ip:"* ]] && is=in
      [[ $is == "$3" ]] && return 0
    fi
    sleep 0.3
  done
  return 1
}

# Traefik stops sending to it; it goes on answering what it has. Never the only
# one: the caller has seen the other instance in Traefik.
drain() { # service container
  docker exec "$2" touch /tmp/draining </dev/null
  wait_in_traefik "$1" "$2" out || log "$1: Traefik still sends to $2; going on, a few requests may fail"
  sleep 1
}

has_drain() { docker inspect -f '{{json .Config.Healthcheck.Test}}' "$1" | grep -q /tmp/draining; }

remove_relief() { # service
  docker stop "$(relief_of "$1")" >/dev/null && docker rm "$(relief_of "$1")" >/dev/null
}

labels_running() { docker inspect "$(main_of "$1")" | jq -S '.[0].Config.Labels | with_entries(select(.key | startswith("traefik.")))'; }
labels_new() { compose config --format json | jq -S --arg s "$1" '.services[$s].labels | with_entries(select(.key | startswith("traefik.")))'; }

# Statements after which the version still running could fail.
BREAKING='DROP[[:space:]]+(TABLE|COLUMN|TYPE)|RENAME[[:space:]]+(TO|COLUMN|VALUE)|SET[[:space:]]+NOT[[:space:]]+NULL|SET[[:space:]]+DATA[[:space:]]+TYPE|ALTER[[:space:]]+COLUMN[^;]*[[:space:]]TYPE[[:space:]]'

# A new column the old version does not fill in, so it could not save.
required_without_default() {
  tr ',;' '\n\n' <<<"$1" | grep -iE 'ADD[[:space:]]+COLUMN' | grep -iE 'NOT[[:space:]]+NULL' | grep -qviE 'DEFAULT|SERIAL|GENERATED'
}

check_migrations() {
  local new sql found=0
  new=$(comm -13 \
    <(docker exec "$(main_of backend)" ls prisma/migrations </dev/null | sort) \
    <(docker run --rm --entrypoint ls kiraroom-backend:local prisma/migrations </dev/null | sort))
  [[ -n "$new" ]] || { log "backend: no new migrations"; return 0; }
  for m in $new; do
    sql=$(docker run --rm --entrypoint cat kiraroom-backend:local "prisma/migrations/$m/migration.sql" </dev/null)
    sql=$(grep -vE '^[[:space:]]*--' <<<"$sql" | tr '\n' ' ')
    if grep -qiE "$BREAKING" <<<"$sql" || required_without_default "$sql"; then
      log "backend: migration $m removes, renames or tightens something"
      found=1
    else
      log "backend: migration $m only adds"
    fi
  done
  [[ $found -eq 0 || $MIGRATIONS_REVIEWED -eq 1 ]]
}

# The big jobs start on the hour, and a job due while no instance runs them
# waits for its next turn: keep the change away from it.
away_from_the_hour() {
  local min
  while min=$((10#$(date -u +%M))) && ((min >= 58 || min < 1)); do
    log "Waiting for the hour's jobs to start"
    sleep 15
  done
}

# ---- Everything that can refuse comes before the first change ------------
for s in "${SERVICES[@]}"; do
  docker image inspect "kiraroom-$s:local" >/dev/null 2>&1 || fail "there is no image kiraroom-$s:local. Nothing changed."
  [[ $WITH_CUT -eq 1 ]] && continue
  [[ "$(health "$(main_of "$s")")" == healthy ]] || fail "$(main_of "$s") is not healthy. Nothing changed; use --with-cut to replace it."
  [[ "$(health "$(relief_of "$s")")" == missing ]] || fail "$(relief_of "$s") is still here from another run. Look at it, then: docker stop + docker rm. Nothing changed."
  if ! diff <(labels_running "$s") <(labels_new "$s") >/dev/null; then
    fail "the Traefik labels of $s change, and two versions with different ones break the route. Nothing changed; use --with-cut this time."
  fi
  has_drain "$(main_of "$s")" || fail "the $s now running is from before this script and cannot be drained. Nothing changed; use --with-cut this time."
  if [[ "$s" == backend ]] && ! check_migrations; then
    fail "the old version could fail with those migrations applied. Nothing changed; read them, then --migrations-reviewed or --with-cut."
  fi
done
if [[ $WITH_CUT -eq 0 ]]; then
  free_mb=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
  ((free_mb >= MIN_FREE_MB)) || fail "only $free_mb MB of memory free, and for a minute there are two instances. Nothing changed."
fi

for s in "${SERVICES[@]}"; do
  main=$(main_of "$s")
  relief=$(relief_of "$s")
  [[ "$s" == backend ]] && away_from_the_hour

  if [[ $WITH_CUT -eq 1 ]]; then
    log "$s: replacing it the old way, with a cut"
    compose up -d --no-deps --no-build --force-recreate "$s"
    wait_healthy "$main" || { docker logs --tail 60 "$main" 2>&1; fail "$main is not healthy: KiraRoom's $s is NOT answering."; }
    log "$s: healthy"
    continue
  fi

  log "$s: starting the relief instance"
  extra=()
  [[ "$s" == backend ]] && extra=(-e RELIEF_INSTANCE=true)
  compose run -d --no-deps --use-aliases --name "$relief" "${extra[@]}" "$s" >/dev/null
  if ! wait_healthy "$relief" || ! wait_in_traefik "$s" "$relief" in; then
    docker logs --tail 30 "$relief" 2>&1 || true
    remove_relief "$s" || true
    fail "the new $s does not start. The old version is still serving, untouched."
  fi

  log "$s: replacing the usual container"
  drain "$s" "$main"
  compose up -d --no-deps --no-build --force-recreate "$s"
  if ! wait_healthy "$main" || ! wait_in_traefik "$s" "$main" in; then
    docker logs --tail 30 "$main" 2>&1 || true
    fail "$main does not start. $relief is serving with the new version, WITHOUT scheduled jobs: fix it or go back soon."
  fi

  log "$s: removing the relief instance"
  drain "$s" "$relief"
  remove_relief "$s"
  log "$s: done"
done

log "Done"
