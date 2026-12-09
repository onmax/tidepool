#!/usr/bin/env bash
# Deploy the committed HEAD to a Docker host over SSH.
#
#   scripts/deploy-docker.sh <ssh target> <remote dir> <health url>
#   DOCKER_SSH=<ssh target> DOCKER_DIR=<remote dir> HEALTH_URL=<url> scripts/deploy-docker.sh
#
# The script sends `git archive HEAD`, so uncommitted and ignored files never ship. It never
# writes or deletes the files that only the host keeps: `.env*`, `compose.override.yaml`,
# `cli.sh`, `conn.sh` and `sample.sh`. The host lists the files of each deploy in
# `.deployed-files`; the next deploy deletes only the files of that list that HEAD no longer has.
# Then it runs `docker compose up -d --build`, writes `DEPLOYED_COMMIT`, and waits until
# HEALTH_URL answers 2xx.
# Set CLI_IMAGE=<tag> to also build the `build` stage as the image that runs `vitehub` on the host.
set -euo pipefail
cd "$(dirname "$0")/.."

ssh_target=${1:-${DOCKER_SSH:?set DOCKER_SSH or pass the SSH target}}
remote_dir=${2:-${DOCKER_DIR:?set DOCKER_DIR or pass the remote dir}}
health_url=${3:-${HEALTH_URL:?set HEALTH_URL or pass the health URL}}

commit=$(git rev-parse --short HEAD)
if [ -z "$(git branch -r --contains HEAD)" ]; then
  echo "HEAD $commit is on no remote branch: push it first." >&2
  exit 1
fi

keep=('.env*' compose.override.yaml cli.sh conn.sh sample.sh DEPLOYED_COMMIT .deployed-files)
excludes=()
for name in "${keep[@]}"; do excludes+=(":(exclude)$name"); done

tarball=.deploy-$commit.tar
echo "Sending $commit to $ssh_target:$remote_dir"
git archive --format=tar HEAD -- . "${excludes[@]}" \
  | ssh "$ssh_target" "mkdir -p '$remote_dir' && cat > '$remote_dir/$tarball'"

ssh "$ssh_target" bash -s -- "$remote_dir" "$tarball" "$commit" "${CLI_IMAGE:-}" <<'REMOTE'
set -euo pipefail
cd "$1"
tarball=$2 commit=$3 cli_image=$4
tar -tf "$tarball" | grep -v '/$' | sort > .deploy-files.new
if [ -f .deployed-files ]; then
  comm -23 .deployed-files .deploy-files.new | while IFS= read -r file; do rm -f -- "$file"; done
fi
tar -xf "$tarball"
rm "$tarball"
mv .deploy-files.new .deployed-files
docker compose up -d --build
if [ -n "$cli_image" ]; then docker build --quiet --target build -t "$cli_image" .; fi
echo "$commit" > DEPLOYED_COMMIT
REMOTE

for _ in $(seq 60); do
  if curl -fsS -o /dev/null "$health_url"; then
    echo "Deployed $commit: $health_url answers"
    exit 0
  fi
  sleep 5
done
echo "Deployed $commit, but $health_url did not answer 2xx in 5 minutes" >&2
exit 1
