variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "region" {
  description = "GCP region (us-central1, us-west1, or us-east1 qualify for e2-micro Always Free)"
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "GCP zone inside the chosen region"
  type        = string
  default     = "us-central1-a"
}

variable "instance_name" {
  description = "Name prefix for the VM, static IP, and firewall rules"
  type        = string
  default     = "messaging-vm"
}

variable "machine_type" {
  description = "Compute Engine machine type (e2-micro is Always Free; e2-small has 2 GB RAM)"
  type        = string
  default     = "e2-micro"
}

variable "ssh_source_ranges" {
  description = "CIDR blocks allowed to SSH into the VM (restrict to your IP in production)"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}
