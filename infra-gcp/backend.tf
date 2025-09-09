terraform {
  backend "gcs" {
    bucket  = "apolloterraform-tfstate"
    prefix  = "terraform/state"
  }
}
