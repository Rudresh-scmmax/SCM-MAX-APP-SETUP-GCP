#!/bin/bash
set -euo pipefail
set -x  # debug mode

if [ $# -lt 1 ]; then
  echo "Usage: $0 <client-name>"
  exit 1
fi

CLIENT=$1

# --- Config ---
TFVARS_FILE="clients/${CLIENT}.tfvars"
GCP_PROJECT="apolloterraform"    # or override via TF vars if dynamic
REGION="asia-south1"
IMAGE_TAG="latest"

# --- Step 0. Terraform init ---
terraform init -reconfigure

# --- Step 1. Create/select workspace ---
if terraform workspace list | grep -q "$CLIENT"; then
  terraform workspace select "$CLIENT"
else
  terraform workspace new "$CLIENT"
  terraform workspace select "$CLIENT"
fi

# --- Step 2. Apply infra-only (Artifact Registry, IAM, buckets, etc.) ---
terraform apply \
  -target=module.artifact_registry \
  -var-file="$TFVARS_FILE" \
  -auto-approve

# --- Step 3. Configure Docker auth for Artifact Registry ---
gcloud auth configure-docker "${REGION}-docker.pkg.dev" -q

# Always refresh Docker login with a fresh token
gcloud auth print-access-token | \
docker login -u oauth2accesstoken --password-stdin "https://${REGION}-docker.pkg.dev"

# --- Step 4. Build & push Python function images ---
for func in forecasting-recommendation-script utility-function correlation-price read-mail-inbox quote-compare news-insight-agent fact-pack
do
  REPO_NAME="${CLIENT}-${func}"
  IMAGE_URI="${REGION}-docker.pkg.dev/${GCP_PROJECT}/${REPO_NAME}/${func}:${IMAGE_TAG}"

  echo "=== Building $func for client $CLIENT ==="

  if [ ! -f "./python_cloud_functions/$func/Dockerfile" ]; then
    echo "ERROR: Missing Dockerfile in ./python_cloud_functions/$func"
    exit 1
  fi

  docker build \
    --platform linux/amd64 \
    -t "$IMAGE_URI" \
    "./python_cloud_functions/$func"

  docker push "$IMAGE_URI"
done

# --- Step 5. Final terraform apply (Cloud Functions, Cloud SQL, API GW, etc.) ---
terraform apply \
  -var-file="$TFVARS_FILE" \
  -auto-approve

echo "=== Deployment complete for client $CLIENT ==="
