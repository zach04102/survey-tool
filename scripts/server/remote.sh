#!/usr/bin/env bash
# Runs ON THE SERVER. scripts/deploy.sh and rollback.sh send it there; it isn't run by hand.
# It touches only the survey-tool container, its images and its own folder. It never prints .env.
set -euo pipefail
umask 077
APP=survey-tool
DIR="${SURVEY_DIR:-/srv/apps/$APP}"
TRIES="${SURVEY_TRIES:-30}"
cd "$DIR"

current_version() { [ ! -f .env ] || sed -n 's/^APP_VERSION=//p' .env | tail -1; }

# Changes the APP_VERSION line of .env and leaves every other line alone.
save_version() {
  local tmp
  tmp="$(mktemp .env.XXXXXX)"
  if [ -f .env ]; then grep -v '^APP_VERSION=' .env > "$tmp" || true; fi
  printf 'APP_VERSION=%s\n' "$1" >> "$tmp"
  mv "$tmp" .env
}

healthy() {
  local i
  for ((i = 0; i < TRIES; i++)); do
    if [ "$(docker inspect --format '{{.Config.Image}} {{.State.Health.Status}}' "$APP" 2>/dev/null || true)" = "$APP:$1 healthy" ]; then return 0; fi
    sleep 2
  done
  return 1
}
start_version() { save_version "$1" && cp "releases/$1.yaml" compose.yaml && docker compose up -d 2>&1 | tail -3; }

# In a function so bash has read the whole script before any command can touch standard input.
main() {
case "${1:-}" in
  release)
    new="$2"; old="$(current_version)"
    docker image inspect "$APP:$new" >/dev/null 2>&1 || { echo "The image for $new wasn't built." >&2; exit 1; }
    [ -f "releases/$new.yaml" ] || { echo "The compose file for $new is missing." >&2; exit 1; }
    echo "Starting $new..."
    start_version "$new" || true
    if healthy "$new"; then
      if [ -n "$old" ] && [ "$old" != "$new" ]; then echo "$old" > previous-version; fi
      # Keep the images of this version and the one before it; older ones only take up space.
      docker images "$APP" --format '{{.Tag}}' | { grep -vxF -e "$new" -e "$(cat previous-version 2>/dev/null || echo "$new")" || true; } \
        | while read -r tag; do docker rmi "$APP:$tag" >/dev/null 2>&1 || true; done
      echo "OK: $new is running and healthy."
      exit 0
    fi
    echo "$new did not pass its health check. Its last log lines:" >&2
    docker logs --tail 20 "$APP" >&2 2>&1 || true
    if [ -n "$old" ] && [ "$old" != "$new" ] && [ -f "releases/$old.yaml" ]; then
      echo "Going back to $old..." >&2
      start_version "$old" || true
      if healthy "$old"; then echo "The previous version, $old, is running again." >&2; else echo "The previous version isn't healthy either. The survey app is DOWN." >&2; fi
    else
      docker compose stop >/dev/null 2>&1 || true
      echo "There was no earlier version to go back to, so the survey app is stopped." >&2
    fi
    exit 1
    ;;

  rollback)
    now="$(current_version)"; old="$(cat previous-version 2>/dev/null || true)"
    [ -n "$old" ] && [ -f "releases/$old.yaml" ] || { echo "There is no earlier version to go back to." >&2; exit 1; }
    echo "Going from $now back to $old..."
    start_version "$old" || true
    if healthy "$old"; then echo "$now" > previous-version; echo "OK: $old is running and healthy."; else echo "$old isn't healthy. See: docker logs $APP" >&2; exit 1; fi
    ;;

  *) echo "Unknown job." >&2; exit 2 ;;
esac
}
main "$@"
exit
