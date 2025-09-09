output "vpc_id" {
  value = google_compute_network.this.id
}

output "public_subnet_ids" {
  value = [google_compute_subnetwork.public_a.id, google_compute_subnetwork.public_b.id]
}

output "private_subnet_ids" {
  value = [google_compute_subnetwork.private_a.id, google_compute_subnetwork.private_b.id]
}

output "vpc_connector_name" {
  value = google_vpc_access_connector.connector.name
}

output "vpc_self_link" {
  value = google_compute_network.this.self_link
}

output "public_subnet" {
  value = google_compute_subnetwork.public_a.self_link
}

output "private_subnet" {
  value = google_compute_subnetwork.private_a.self_link
}
