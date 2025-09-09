output "frontend_bucket" {
  value = module.frontend.bucket_name
}

output "frontend_cdn" {
  value = module.frontend.cdn_domain
}

output "bastion_public_ip" {
  value = module.bastion.bastion_public_ip
}

output "db_private_ip" {
  value = module.db.private_ip
}

output "py_func_urls" {
  value = { for k, f in module.py_funcs : k => f.url }
}

output "auth_service_url" {
  value = module.auth_api.url
}

output "core_backend_service_url" {
  value = module.core_backend_service.url
}

output "pdf_processor_url" {
  value = module.pdf_processor.url
}
