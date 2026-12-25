# Local observability profile

Start the app and observability stack with:

```sh
docker compose --profile observability up --build
```

The profile adds Vector, Loki, and Grafana. Without `--profile observability`, none of these containers start.

## Files

- `vector.toml` reads Docker-compatible container logs, parses JSON, removes sensitive fields, and writes to Loki.
- `loki-config.yaml` configures single-node filesystem storage and seven-day retention for local development.
- `grafana/provisioning/datasources/loki.yaml` provisions the Loki datasource.
- `grafana/provisioning/dashboards/provider.yaml` loads the dashboard JSON.
- `grafana/dashboards/messaging-overview.json` provides log, authentication, idempotency, and DLQ panels.
- `grafana/provisioning/alerting/rules.yaml` provisions LogQL rules for login spikes, idempotency conflicts, and DLQ events.

Grafana is published on port 3003 by default. Set `GRAFANA_ADMIN_PASSWORD` in `.env` before sharing the host. Alert rules evaluate and appear in Grafana; this local profile does not configure an external notification contact point.

Vector accesses the Docker-compatible engine API socket to collect logs. The Compose bind path defaults to `/var/run/docker.sock`; set `CONTAINER_ENGINE_SOCKET` to a Podman API socket path for a compatible local setup. Keep the profile opt-in because access to an engine socket is highly privileged.
