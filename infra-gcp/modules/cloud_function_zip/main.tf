data "archive_file" "zip" {
  type        = "zip"
  source_dir  = var.source_dir
  output_path = "${path.module}/dist/${var.name}.zip"
}

resource "google_storage_bucket" "function_bucket" {
  name     = "${var.client_name}-functions"
  location = var.region
  project  = var.project_id
  force_destroy = true
}

resource "google_storage_bucket_object" "zip_object" {
  name   = "${var.name}.zip"
  bucket = google_storage_bucket.function_bucket.name
  source = data.archive_file.zip.output_path
}

resource "google_cloudfunctions2_function" "this" {
  name     = "${var.client_name}-${var.name}"
  location = var.region
  project  = var.project_id

  build_config {
    runtime     = var.runtime
    entry_point = var.handler
    source {
      storage_source {
        bucket = google_storage_bucket.function_bucket.name
        object = google_storage_bucket_object.zip_object.name
      }
    }
  }

  service_config {
    available_memory    = var.memory
    timeout_seconds     = var.timeout
    environment_variables = var.env
    max_instance_count  = 3
  }
}
