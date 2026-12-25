#!/bin/bash

set -euo pipefail

# Of each app's images <branch>-<build> on the build host, the newest five stay, and so does <branch>-live.
PROJECT="${1:-}"
BRANCH="${2:-}"
if [ -z "${PROJECT}" ] || [ -z "${BRANCH}" ]; then
	echo "Usage: $0 <registry>/<project> <branch>" >&2
	exit 1
fi

old_images="$(
	docker images --format '{{.Repository}} {{.Tag}}' |
		awk -v project="${PROJECT}/" -v branch="${BRANCH}-" '
			index($1, project) == 1 && index($2, branch) == 1 {
				build = substr($2, length(branch) + 1)
				if (build ~ /^[0-9]+$/) print $1, build
			}' |
		sort -k1,1 -k2,2nr |
		awk -v branch="${BRANCH}-" '++seen[$1] > 5 { print $1 ":" branch $2 }'
)"

if [ -z "${old_images}" ]; then
	echo "No images of ${BRANCH} to remove under ${PROJECT}/."
	exit 0
fi
echo "Removing the older images of ${BRANCH}:"
echo "${old_images}"
echo "${old_images}" | xargs docker rmi -f
