#!/usr/bin/env bash
# Run from WSL: bash scripts/deploy.sh
# Puts the current commit on the server (survey page and admin side). It goes back to the previous version by itself
# if the new one isn't healthy. The backend isn't part of this: .github/workflows/apps-script.yml deploys that.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${SURVEY_HOST:-cs-server}"
DIR="${SURVEY_DIR:-/srv/apps/survey-tool}"
[ $# -eq 0 ] || { echo "This takes no options." >&2; exit 2; }
if [ -n "$(git status --porcelain)" ]; then
  echo "There is uncommitted work, so nothing was deployed. Commit it first." >&2; exit 1
fi
commit="$(git rev-parse HEAD)"; version="$(git rev-parse --short=12 HEAD)"
echo "Deploying $version ($(git rev-parse --abbrev-ref HEAD)) to $HOST"
echo "Building on the server (a few minutes the first time)..."
git archive "$commit" | ssh "$HOST" "set -e; umask 077; mkdir -p $DIR/releases; cd $DIR; rm -rf build-$version; mkdir build-$version; trap 'rm -rf $DIR/build-$version' EXIT
  tar -x -C build-$version; chmod -R a+rX build-$version
  docker build --quiet --label org.opencontainers.image.revision=$commit -t survey-tool:$version build-$version
  cp build-$version/compose.yaml releases/$version.yaml"
ssh "$HOST" "SURVEY_DIR=$DIR bash -s -- release $version" < scripts/server/remote.sh
