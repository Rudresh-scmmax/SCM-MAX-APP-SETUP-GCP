output "repository_urls" {
  description = "List of Artifact Registry repository URLs"
  value       = [
    for r in google_artifact_registry_repository.repos :
    "us-docker.pkg.dev/${r.project}/${r.repository_id}"
  ]
}
