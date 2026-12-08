#!/usr/bin/env bash
set -euo pipefail

# Sweeps stale `pr-environments/pr-<N>/` artifact prefixes from GCS once their
# pull request is closed or merged. Strictly scoped to `pr-<digits>/` so
# `staging/`, `production/`, `bootstrap/`, and `commands*/` are never touched.

: "${PR_TEST_GCS_BUCKET:?PR_TEST_GCS_BUCKET is required}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
APPLY="${APPLY:-false}"

prefixes="$(gsutil ls "gs://${PR_TEST_GCS_BUCKET}/pr-environments/" 2>/dev/null || true)"
removed=0
kept=0

while IFS= read -r uri; do
  [ -n "$uri" ] || continue
  leaf="${uri%/}"
  leaf="${leaf##*/}"
  if [[ ! "$leaf" =~ ^pr-([0-9]+)$ ]]; then
    continue
  fi

  pr_num="${BASH_REMATCH[1]}"
  state="$(gh api "repos/${GITHUB_REPOSITORY}/pulls/${pr_num}" --jq '.state' 2>/dev/null || echo 'not_found')"
  if [ "$state" = "open" ]; then
    echo "KEEP  $uri (PR #$pr_num is open)"
    kept=$((kept + 1))
    continue
  fi

  if [ "$APPLY" = "true" ]; then
    echo "PRUNE $uri (PR #$pr_num state=$state)"
    gsutil -m rm -r "$uri"
    removed=$((removed + 1))
  else
    echo "DRY-RUN would prune $uri (PR #$pr_num state=$state)"
    removed=$((removed + 1))
  fi
done <<< "$prefixes"

echo "GC summary: pruned=$removed kept=$kept apply=$APPLY"
