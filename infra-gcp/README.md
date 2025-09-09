# Single-tenant SaaS – Per-client Infra


## Prereqs
- Terraform >= 1.6
- AWS account access for each client
- For cross-account deploy via CI: a role the pipeline can assume in each client account


## Usage


```bash
cd infra
terraform init
terraform workspace new client1 || terraform workspace select client1
terraform apply -var-file="clients/client1.tfvars"