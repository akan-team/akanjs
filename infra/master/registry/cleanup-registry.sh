#!/bin/bash

set -euo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/../jenkins/credentials.sh"
# Add --insecure to the curl command below for https with a self-signed certificate.

# The registry is shared between projects: a pipeline removes only what it pushed, the repositories under <project>/.
PROJECT="${1:-}"
if ! [[ "${PROJECT}" =~ ^[a-z0-9]+([._-][a-z0-9]+)*$ ]]; then
	echo "Usage: $0 <project> [<branch>]. Only the repositories under <project>/ are cleaned." >&2
	exit 1
fi

# With a branch, each repository keeps the newest five of its tags <branch>-<build>, the images a rollback can go back
# to. Another branch's are left to its own pipeline: one of them may be older than five builds and still deployed.
BRANCH="${2:-}"

# Apply defaults only when credentials.sh did not provide them.
: "${REGISTRY_DIR:=$HOME/registry/data/docker/registry/v2/repositories}"
: "${REGISTRY_URL:=http://localhost:5000}"
REGISTRY_URL="${REGISTRY_URL%/}"
REGISTRY_DIR="${REGISTRY_DIR%/}"
: "${REGISTRY_BLOBS_DIR:=$(dirname "${REGISTRY_DIR}")/blobs/sha256}"

PROJECT_DIR="${REGISTRY_DIR}/${PROJECT}"
if [ ! -d "${PROJECT_DIR}" ]; then
	echo "No repositories under ${PROJECT}/, nothing to clean: ${PROJECT_DIR}"
	exit 0
fi

if [ ! -d "${REGISTRY_BLOBS_DIR}" ]; then
	echo "REGISTRY_BLOBS_DIR does not exist, so a tagged image index cannot be read: ${REGISTRY_BLOBS_DIR}" >&2
	exit 1
fi

# The registry requires a login. Use REGISTRY_USER/REGISTRY_PASSWORD from credentials.sh when set, otherwise the
# pull secret Jenkins copies to infra/master/regcred.yaml in "Prepare Master" (a .dockerconfigjson of this registry).
REGCRED_PATH="${SCRIPT_DIR}/../regcred.yaml"
registry_auth=""
if [ -n "${REGISTRY_USER:-}" ] && [ -n "${REGISTRY_PASSWORD:-}" ]; then
	registry_auth="$(printf '%s:%s' "${REGISTRY_USER}" "${REGISTRY_PASSWORD}" | base64 | tr -d '\n')"
elif [ -f "${REGCRED_PATH}" ]; then
	dockerconfigjson="$(sed -n 's/^[[:space:]]*\.dockerconfigjson:[[:space:]]*//p' "${REGCRED_PATH}" | head -n 1)"
	if [ -n "${dockerconfigjson}" ]; then
		registry_auth="$(printf '%s' "${dockerconfigjson}" | base64 -d | sed -n 's/.*"auth"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
	fi
fi
curl_auth=()
if [ -n "${registry_auth}" ]; then
	curl_auth=(-H "Authorization: Basic ${registry_auth}")
else
	echo "No registry credentials: set REGISTRY_USER/REGISTRY_PASSWORD in credentials.sh or provide ${REGCRED_PATH}." >&2
fi

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

# Newest first by when the tag was pushed: a Jenkins job made anew counts its builds from 1 again.
expired_tags() {
	if [ -z "${BRANCH}" ] || [ ! -d "$1/tags" ]; then return; fi
	ls -1t "$1/tags" | awk -v branch="${BRANCH}-" '
		index($0, branch) == 1 && substr($0, length(branch) + 1) ~ /^[0-9]+$/ && ++seen > 5'
}

# A link file holds "sha256:<hex>" and no newline, so each is read on its own.
tagged_digests() {
	{ find "$1/tags" -type f -path "*/current/link" 2>/dev/null || true; } | while IFS= read -r link; do
		tag="${link%/current/link}"
		if grep -qxF -e "${tag##*/}" "${work}/expired"; then continue; fi
		digest="$(<"${link}")"
		echo "${digest#sha256:}"
	done | sort -u
}

count=0
total=0

while IFS= read -r manifests_dir; do
	repo="${manifests_dir#"${REGISTRY_DIR}/"}"
	repo="${repo%/_manifests}"

	{ find "${manifests_dir}/revisions/sha256" -mindepth 2 -maxdepth 2 -type f -name link 2>/dev/null || true; } | awk -F/ '{print $(NF-1)}' | sort -u > "${work}/revisions"
	expired_tags "${manifests_dir}" > "${work}/expired"
	tagged_digests "${manifests_dir}" | comm -12 - "${work}/revisions" > "${work}/kept"

	# A tagged image index lists manifests that carry no tag of their own: its platforms and attestations stay with it.
	cp "${work}/kept" "${work}/queue"
	unreadable=""
	while [ -s "${work}/queue" ]; do
		: > "${work}/listed"
		while IFS= read -r digest; do
			blob="${REGISTRY_BLOBS_DIR}/${digest:0:2}/${digest}/data"
			if [ ! -r "${blob}" ]; then
				unreadable="${digest}"
				break 2
			fi
			{ grep -o 'sha256:[a-f0-9]\{64\}' "${blob}" || true; } | sed 's/^sha256://' >> "${work}/listed"
		done < "${work}/queue"
		sort -u "${work}/listed" | comm -12 - "${work}/revisions" | comm -23 - "${work}/kept" > "${work}/queue.next"
		sort -u "${work}/kept" "${work}/queue.next" > "${work}/kept.next"
		mv "${work}/kept.next" "${work}/kept"
		mv "${work}/queue.next" "${work}/queue"
	done
	if [ -n "${unreadable}" ]; then
		echo "Skipping ${repo}: its tagged manifest sha256:${unreadable} cannot be read in ${REGISTRY_BLOBS_DIR}, so what it lists is unknown." >&2
		continue
	fi

	comm -23 "${work}/revisions" "${work}/kept" > "${work}/untagged"
	while IFS= read -r digest; do
		total=$((total + 1))
		delete_status="$(curl -s -o /dev/null -w "%{http_code}" ${curl_auth[@]+"${curl_auth[@]}"} -X DELETE "${REGISTRY_URL}/v2/${repo}/manifests/sha256:${digest}")" || delete_status="000"

		case "${delete_status}" in
			2*)
				count=$((count + 1))
				;;
			000|401|403|405)
				echo "Registry refused delete request for ${repo}@sha256:${digest} with HTTP ${delete_status}. Check registry connectivity, login credentials, delete permissions, and delete-enabled config." >&2
				exit 1
				;;
			*)
				echo "Failed to delete ${repo}@sha256:${digest} with HTTP ${delete_status}, skipping." >&2
				;;
		esac
	done < "${work}/untagged"
done < <(find "${PROJECT_DIR}" -type d -name _manifests | sort)

echo "Deleted ${count} of ${total} manifests no kept tag names under ${PROJECT}/."
