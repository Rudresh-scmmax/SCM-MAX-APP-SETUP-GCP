# GCS bucket for frontend
resource "google_storage_bucket" "frontend" {
  name                        = "${var.client_name}-frontend"
  location                    = var.region
  project                     = var.project_id
  uniform_bucket_level_access = true
}

# Optional Cloud CDN via backend bucket
resource "google_compute_backend_bucket" "frontend" {
  name        = "${var.client_name}-frontend-backend"
  bucket_name = google_storage_bucket.frontend.name
  project     = var.project_id
  enable_cdn  = true
}
