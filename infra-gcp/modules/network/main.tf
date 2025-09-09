resource "google_compute_network" "this" {
  name                    = "${var.client_name}-vpc"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "public_a" {
  name          = "${var.client_name}-public-a"
  ip_cidr_range = cidrsubnet(var.vpc_cidr, 8, 0)
  region        = var.region
  network       = google_compute_network.this.id
}

resource "google_compute_subnetwork" "public_b" {
  name          = "${var.client_name}-public-b"
  ip_cidr_range = cidrsubnet(var.vpc_cidr, 8, 1)
  region        = var.region
  network       = google_compute_network.this.id
}

resource "google_compute_subnetwork" "private_a" {
  name          = "${var.client_name}-private-a"
  ip_cidr_range = cidrsubnet(var.vpc_cidr, 8, 2)
  region        = var.region
  network       = google_compute_network.this.id
}

resource "google_compute_subnetwork" "private_b" {
  name          = "${var.client_name}-private-b"
  ip_cidr_range = cidrsubnet(var.vpc_cidr, 8, 3)
  region        = var.region
  network       = google_compute_network.this.id
}

resource "google_vpc_access_connector" "connector" {
  name    = "${var.client_name}-vpc-connector"
  region  = var.region
  network = google_compute_network.this.name
}
