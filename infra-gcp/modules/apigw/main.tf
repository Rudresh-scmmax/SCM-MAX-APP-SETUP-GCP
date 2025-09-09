resource "google_api_gateway_api" "this" {
  provider = google
  api_id   = "${var.client_name}-api"
  project  = var.project_id
}

resource "google_api_gateway_api_config" "this" {
  provider     = google
  api          = google_api_gateway_api.this.api_id
  api_config_id = "${var.client_name}-config"
  project      = var.project_id

  openapi_documents {
    document {
      path     = "openapi-spec.yaml"
      contents = templatefile("${path.module}/openapi-spec.tpl", {
        routes = var.routes
      })
    }
  }
}

resource "google_api_gateway_gateway" "this" {
  provider   = google
  region     = var.region
  project    = var.project_id
  gateway_id = "${var.client_name}-gateway"
  api_config = google_api_gateway_api_config.this.id
}
