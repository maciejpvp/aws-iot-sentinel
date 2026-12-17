# Supply bucket, region, account and the unique stack key at init time.
terraform {
  backend "s3" {
    encrypt      = true
    use_lockfile = true
  }
}
