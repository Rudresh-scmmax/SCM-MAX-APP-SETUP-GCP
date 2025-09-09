variable "client_name" {
  type = string
}

variable "repo_names" {
  type = list(string)
}

variable "project_id" {
  type        = string
  description = "GCP Project ID where Artifact Registry will be created"
}

variable "region" {
  type        = string
  description = "Region for Artifact Registry"
}
