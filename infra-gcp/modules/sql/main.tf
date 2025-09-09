resource "google_sql_database_instance" "this" {
  name             = "${var.client_name}-sql"
  database_version = "POSTGRES_15"
  region           = var.region
  project          = var.project_id

  settings {
    tier = "db-f1-micro"
    ip_configuration {
      private_network = var.vpc_self_link
    }
  }
}

resource "google_sql_database" "db" {
  name     = var.db_name
  instance = google_sql_database_instance.this.name
  project  = var.project_id
}

resource "google_sql_user" "user" {
  name     = var.db_username
  instance = google_sql_database_instance.this.name
  password = var.db_password
  project  = var.project_id
}
