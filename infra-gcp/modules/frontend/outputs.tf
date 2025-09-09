output "bucket_name" {
  value = google_storage_bucket.frontend.name
}

output "cdn_domain" {
  value = var.domain_name != null ? var.domain_name : "${google_storage_bucket.frontend.name}.cdn.example.com"
}
