# Client identification
client_name  = "client1"

# GCP project & location
gcp_project  = "apolloterraform"        # your GCP project ID
gcp_region   = "asia-south1"            # region for SQL, Artifact Registry, etc.
gcp_zone     = "asia-south1-a"          # zone for bastion VM

# Database (Cloud SQL Postgres)
db_name      = "client1db"
db_username  = "appuser"
db_password  = "ChangeMe123!"
db_instance_class = "db-f1-micro"       # Cloud SQL tier (customize per client)

# Optional frontend domain (if you have a domain)
# domain_name = "app.client1.example.com"

# Python container repos + tags (Artifact Registry)
python_func_repo_names = [
  "forecasting-recommendation-script",
  "utility-function",
  "correlation-price",
  "read-mail-inbox",
  "quote-compare",
  "news-insight-agent",
  "fact-pack"
]

python_func_image_tags = [
  "v1.0.0",
  "v1.0.0",
  "v1.0.0",
  "v1.0.0",
  "v1.0.0",
  "v1.0.0",
  "v1.0.0"
]

# Bastion access
my_ip = "2405:201:d01b:80d3:d864:4501:8cf6:3d37/128"        # replace with your local IP in CIDR
