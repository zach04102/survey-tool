#!/usr/bin/env bash
# Run from WSL: bash scripts/rollback.sh
# Puts the previous version of the survey app back on the server. Run it again to undo the undo.
set -euo pipefail
cd "$(dirname "$0")/.."
ssh "${SURVEY_HOST:-cs-server}" "SURVEY_DIR=${SURVEY_DIR:-/srv/apps/survey-tool} bash -s -- rollback" < scripts/server/remote.sh
