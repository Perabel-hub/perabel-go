#!/usr/bin/env bash
set -euo pipefail

# Executed on the GCP VM via SSH; arguments identify the commit that passed CI.
service=go-server
commit="${1:?Expected a tested commit SHA}"
repository="${2:?Expected the GitHub owner/repository}"
backend_dir="$HOME/backend"
project_dir="$HOME/$service"

if [[ ! "$commit" =~ ^[0-9a-f]{40}$ ]] ||
   [[ ! "$repository" =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]]; then
  echo "Invalid deployment commit or repository." >&2
  exit 1
fi
export GIT_TERMINAL_PROMPT=0
for required in git docker flock; do
  command -v "$required" >/dev/null || {
    echo "Install $required on the deployment server." >&2
    exit 1
  }
done
if [[ ! -f "$backend_dir/docker-compose.yaml" || ! -f "$backend_dir/.env" ]]; then
  echo "Prepare ~/backend/docker-compose.yaml and ~/backend/.env first." >&2
  exit 1
fi

# Built by GitHub Actions and loaded before this script runs. The VM never builds.
image="perabel-go:master-$commit"
trap 'docker image rm "$image" >/dev/null 2>&1 || true' EXIT

# Repository-level Actions concurrency cannot serialize different repositories.
# backend's deployment workflow uses this same VM-side lock.
exec 9>"$HOME/.perabel-deploy.lock"
flock -w 900 9

compose() {
  docker compose --project-directory "$backend_dir" \
    --env-file "$backend_dir/.env" -f "$backend_dir/docker-compose.yaml" "$@"
}
docker image inspect "$image" >/dev/null || { echo "Missing $image: rerun the deployment workflow." >&2; exit 1; }
# grep must read to the end: with -q it stops early, and pipefail then reports the cut off Compose as a failure.
if ! compose config --services | grep -Fx "$service" >/dev/null; then
  echo "Update ~/backend first: its Compose file must define $service." >&2
  exit 1
fi
if ! compose ps --status running --services nats | grep -Fx nats >/dev/null; then
  echo "Start the central NATS service from ~/backend before deploying games." >&2
  exit 1
fi

if [[ ! -e "$project_dir/.git" ]]; then
  # Private repositories must be cloned once with the VM's GitHub credentials.
  git clone --branch master --single-branch "https://github.com/$repository.git" "$project_dir"
fi
git -C "$project_dir" fetch --no-tags origin master
latest=$(git -C "$project_dir" rev-parse FETCH_HEAD)
if [[ "$latest" != "$commit" ]]; then
  echo "Skipping an outdated deployment: master has advanced beyond $commit."
  exit 0
fi
if [[ -n "$(git -C "$project_dir" status --porcelain)" ]]; then
  echo "$project_dir has local changes; commit or stash them before deploying." >&2
  exit 1
fi
git -C "$project_dir" reset --hard "$commit"
if [[ ! -f "$project_dir/package-lock.json" ]]; then
  echo "The checkout is not a game server project: package-lock.json is missing." >&2
  exit 1
fi

# Use the existing central Compose project, not a second standalone game stack.
# A missing image fails above and leaves the current container running.
docker tag "$image" perabel-go:local
if ! compose up -d --no-build --no-deps --wait --wait-timeout 120 "$service"; then
  echo "Worker health check failed: $service" >&2
  compose logs --tail 100 "$service" >&2 || true
  exit 1
fi
compose ps "$service"
echo "Deployed $service at $commit."
