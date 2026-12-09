terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.45"
    }
    doppler = {
      source = "DopplerHQ/doppler"
    }
    clickhouse = {
      source = "ClickHouse/clickhouse"
    }
  }
}
