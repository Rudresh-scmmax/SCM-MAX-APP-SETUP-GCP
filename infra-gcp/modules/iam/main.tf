resource "google_service_account" "functions" {
  account_id   = "${var.client_name}-functions"
  display_name = "${var.client_name} Cloud Functions SA"
  project      = var.project_id
}
