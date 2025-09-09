variable "client_name" { type = string }
variable "name" { type = string }
variable "image_uri" { type = string }
variable "region" { type = string }
variable "project_id" { type = string }
variable "memory" {
  type    = number
  default = 512
}
variable "timeout" {
  type    = number
  default = 30
}
variable "env" {
  type    = map(string)
  default = {}
}
