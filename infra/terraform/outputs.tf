output "public_ip" {
  description = "Static external IPv4 address — point your API domain A record here"
  value       = google_compute_address.messaging_ip.address
}

output "ssh_command" {
  description = "Connect to the VM with gcloud"
  value       = "gcloud compute ssh ${google_compute_instance.messaging_vm.name} --zone=${var.zone} --project=${var.project_id}"
}
