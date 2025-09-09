output "invoke_url" {
  description = "Base URL of the API Gateway"
  value       = google_api_gateway_gateway.this.default_hostname
}
