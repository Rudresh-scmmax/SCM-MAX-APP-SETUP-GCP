resource "google_artifact_registry_repository" "repos" {
  for_each = toset(var.repo_names)

  location      = var.region
  repository_id = "${var.client_name}-${each.key}"
  description   = "Artifact Registry for ${var.client_name} - ${each.key}"
  format        = "DOCKER"

  docker_config {
    immutable_tags = false
  }
}

