variable "name" { type = string }
variable "region" { type = string }
variable "account_id" { type = string }
variable "bucket" { type = string }
variable "database" { type = string }
variable "table" { type = string }
variable "repository" { type = string }
variable "image_digest" {
  type     = string
  nullable = false
  validation {
    condition     = can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "Supply an immutable ECR image digest."
  }
}
variable "network" {
  type = object({
    subnet_id         = string
    security_group_id = string
    assign_public_ip  = bool
  })
}

variable "analytics" {
  type    = bool
  default = false
}

variable "limits" {
  type = object({
    memory_mib      = number
    timeout_seconds = number
  })
  nullable = false
  validation {
    condition = (
      var.limits.memory_mib >= 2048 && var.limits.memory_mib <= 8192 &&
      var.limits.memory_mib % 1024 == 0 && var.limits.timeout_seconds >= 60
    )
    error_message = "Use 2–8 GiB in 1 GiB steps for one Fargate vCPU and a timeout of at least 60 seconds."
  }
}
