#!/bin/bash
# Copy to credentials.sh in this folder, which git ignores, and fill it in. JENKINS_CREDENTIALS_FILE names another file.

# uploadEnv, downloadEnv, uploadSecret, downloadSecret: the host that keeps ~/secrets/<repo name>
JENKINS_SECRET_REPO_NAME="<repo-name>"
JENKINS_SECRET_SSH_HOST="<secret-host>"
JENKINS_SECRET_SSH_USER="<ssh-user>"
JENKINS_SECRET_SSH_PORT="22"

# registerEnv, registerSecret: the Jenkins server, and an account that may edit its credentials
JENKINS_URL="https://<jenkins-host>"
JENKINS_USER="<jenkins-user>"
JENKINS_USER_PASS="<jenkins-password>"

# registry/cleanup-registry.sh: unset, it takes the login from infra/master/regcred.yaml and the paths shown here
# REGISTRY_USER="<registry-user>"
# REGISTRY_PASSWORD="<registry-password>"
# REGISTRY_URL="http://localhost:5000"
# REGISTRY_DIR="$HOME/registry/data/docker/registry/v2/repositories"
# REGISTRY_BLOBS_DIR="$HOME/registry/data/docker/registry/v2/blobs/sha256"
