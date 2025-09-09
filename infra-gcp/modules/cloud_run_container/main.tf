resource "google_cloud_run_service" "this" {
  name     = "${var.client_name}-${var.name}"
  location = var.region
  project  = var.project_id

  template {
    spec {
      containers {
        image = var.image_uri

        # Correct environment variable block
        dynamic "env" {
          for_each = var.env
          content {
            name  = env.key
            value = env.value
          }
        }

        resources {
          limits = {
            memory = "${var.memory}Mi"
          }
        }
      }
      timeout_seconds = var.timeout
    }
  }

  traffic {
    percent         = 100
    latest_revision = true
  }
}
