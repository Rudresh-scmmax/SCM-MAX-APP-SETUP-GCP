variable "client_name" { type = string }
variable "name" { type = string }
variable "handler" { type = string }
variable "runtime" { type = string }
variable "region" { type = string }
variable "project_id" { type = string }
variable "memory" {
  type    = number
  default = 512
}
variable "timeout" {
  type    = number
  default = 60
}
variable "env" {
  type    = map(string)
  default = {}
}
variable "source_dir" { type = string }
