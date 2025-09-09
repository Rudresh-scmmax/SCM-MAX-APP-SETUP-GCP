
# -------------------
# NETWORK MODULE
# -------------------
module "network" {
  source      = "./modules/network"
  client_name = var.client_name
  vpc_cidr    = var.vpc_cidr
  region      = var.region
}

# -------------------
# IAM SERVICE ACCOUNT
# -------------------
module "iam" {
  source      = "./modules/iam"
  client_name = var.client_name
  project_id  = var.project_id
}

# -------------------
# ARTIFACT REGISTRY
# -------------------
module "artifact_registry" {
  source      = "./modules/artifact_registry"
  client_name = var.client_name
  project_id  = var.project_id
  region      = var.region

  repo_names = [
    "forecasting-recommendation-script",
    "utility-function",
    "correlation-price",
    "read-mail-inbox",
    "quote-compare",
    "news-insight-agent",
    "fact-pack"
  ]
}

# -------------------
# SQL MODULE
# -------------------
module "db" {
  source       = "./modules/sql"
  client_name  = var.client_name
  project_id   = var.project_id
  region       = var.region
  db_name      = var.db_name
  db_username  = var.db_username
  db_password  = var.db_password
  vpc_self_link = module.network.vpc_self_link
}

# -------------------
# FRONTEND MODULE
# -------------------
module "frontend" {
  source      = "./modules/frontend"
  client_name = var.client_name
  project_id  = var.project_id
  region      = var.region
  domain_name = var.frontend_domain
}

# -------------------
# BASTION MODULE
# -------------------
module "bastion" {
  source       = "./modules/bastion"
  client_name  = var.client_name
  project_id   = var.project_id
  region       = var.region
  zone         = var.zone
  vpc_self_link = module.network.vpc_self_link
  subnet       = module.network.public_subnet
  my_ip        = var.my_ip
}

# -------------------
# PYTHON CLOUD RUN FUNCTIONS
# -------------------
locals {
  py_funcs = [
    "forecasting-recommendation-script",
    "utility-function",
    "correlation-price",
    "read-mail-inbox",
    "quote-compare",
    "news-insight-agent",
    "fact-pack"
  ]
}

module "py_funcs" {
  source      = "./modules/cloud_run_container"
  for_each    = toset(local.py_funcs)
  client_name = var.client_name
  name        = each.key
  image_uri   = "${var.region}-docker.pkg.dev/${var.project_id}/${var.client_name}-${each.key}/${each.key}:latest"
  region      = var.region
  project_id  = var.project_id
  env = {
    DB_HOST     = module.db.private_ip
    DB_USER     = var.db_username
    DB_NAME     = var.db_name
    DB_PASSWORD = var.db_password
  }
}

# -------------------
# NODE CLOUD FUNCTIONS (ZIP)
# -------------------
module "auth_api" {
  source      = "./modules/cloud_function_zip"
  client_name = var.client_name
  name        = "auth-api"
  runtime     = "nodejs20"
  handler     = "handler"
  region      = var.region
  project_id  = var.project_id
  source_dir  = "./node_cloud_functions/auth-api"
  env = {
    DB_HOST     = module.db.private_ip
    DB_USER     = var.db_username
    DB_NAME     = var.db_name
    DB_PASSWORD = var.db_password
  }
}

module "core_backend_service" {
  source      = "./modules/cloud_function_zip"
  client_name = var.client_name
  name        = "core-backend-service"
  runtime     = "nodejs20"
  handler     = "handler"
  region      = var.region
  project_id  = var.project_id
  source_dir  = "./node_cloud_functions/core-backend-service"
  env = {
    DB_HOST         = module.db.private_ip
    DB_USER         = var.db_username
    DB_NAME         = var.db_name
    DB_PASSWORD     = var.db_password
    FORECASTING_URL = module.py_funcs["forecasting-recommendation-script"].url
    UTILITY_URL     = module.py_funcs["utility-function"].url
    CORRELATION_URL = module.py_funcs["correlation-price"].url
    MAIL_URL        = module.py_funcs["read-mail-inbox"].url
    QUOTE_URL       = module.py_funcs["quote-compare"].url
    NEWS_URL        = module.py_funcs["news-insight-agent"].url
  }
}

module "pdf_processor" {
  source      = "./modules/cloud_function_zip"
  client_name = var.client_name
  name        = "pdf-processor"
  runtime     = "nodejs20"
  handler     = "handler"
  region      = var.region
  project_id  = var.project_id
  source_dir  = "./node_cloud_functions/pdf-processor"
  env = {
    DB_HOST     = module.db.private_ip
    DB_USER     = var.db_username
    DB_NAME     = var.db_name
    DB_PASSWORD = var.db_password
    BUCKET_NAME = module.frontend.bucket_name
  }
}
