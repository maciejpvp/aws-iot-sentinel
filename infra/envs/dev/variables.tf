variable "dev_target" {
  description = "Approved AWS account and region for this dev stack."
  type = object({
    account_id = string
    region     = string
  })
  nullable = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.dev_target.account_id))
    error_message = "Expected a 12-digit AWS account ID."
  }

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[1-9][0-9]*$", var.dev_target.region))
    error_message = "Expected an AWS region identifier."
  }
}

variable "stack_id" {
  description = "Unique identifier of the ephemeral dev stack."
  type        = string
  nullable    = false

  validation {
    condition     = length(var.stack_id) <= 12 && can(regex("^[a-z0-9]+(-[a-z0-9]+)*$", var.stack_id))
    error_message = "Use at most 12 lowercase letters, digits and internal hyphens for the stack ID."
  }
}

variable "expires_at" {
  description = "UTC expiration timestamp for the dev cleanup check."
  type        = string
  nullable    = false

  validation {
    condition     = endswith(var.expires_at, "Z") && can(timecmp(var.expires_at, var.expires_at))
    error_message = "Expected an RFC 3339 timestamp in UTC ending in Z."
  }
}

variable "network" {
  type = object({
    subnet_id         = string
    security_group_id = string
    assign_public_ip  = bool
  })
  nullable = false
  validation {
    condition = can(regex("^subnet-([a-f0-9]{8}|[a-f0-9]{17})$", var.network.subnet_id)) && (
      var.network.security_group_id == null ? (var.network.assign_public_ip && startswith(var.stack_id, "e2e-") && (var.repository_only || var.e2e)) :
      can(regex("^sg-([a-f0-9]{8}|[a-f0-9]{17})$", var.network.security_group_id))
    ) && var.network.assign_public_ip != null
    error_message = "Only a public E2E run can request a temporary security group."
  }
}

variable "budget" {
  type     = object({ maximum_usd = number, estimated_usd = number })
  nullable = false
}

variable "repository_only" {
  type     = bool
  default  = false
  nullable = false
}

variable "image_digest" {
  type     = string
  default  = ""
  nullable = false
  validation {
    condition     = var.repository_only ? var.image_digest == "" : can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "Only the initial repository plan can omit the worker digest."
  }
}
