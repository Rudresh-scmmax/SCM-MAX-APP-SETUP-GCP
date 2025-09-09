# Firewall rule for SSH
resource "google_compute_firewall" "bastion_ssh" {
  name    = "${var.client_name}-bastion-ssh"
  network = var.vpc_self_link
  project = var.project_id

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }

  source_ranges = [var.my_ip]
}

# Bastion VM
resource "google_compute_instance" "bastion" {
  name         = "${var.client_name}-bastion"
  machine_type = "e2-micro"
  zone         = var.zone
  project      = var.project_id

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-11"
    }
  }

  network_interface {
    subnetwork   = var.subnet
    access_config {} # ephemeral public IP
  }

  tags = ["bastion"]
}
