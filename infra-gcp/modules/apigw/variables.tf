variable "client_name" {
  type = string
}

variable "project_id" {
  type        = string
  description = "GCP Project ID for API Gateway"
}

variable "region" {
  type        = string
  description = "Region where API Gateway will be deployed"
}

variable "routes" {
  description = "List of routes mapping paths to Cloud Function URLs"
  type = list(object({
    path         = string
    function_url = string
  }))
}
