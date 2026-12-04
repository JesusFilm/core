terraform {
  required_version = ">= 1.11.8"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.45"
    }
  }
}
