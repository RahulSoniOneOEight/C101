#!/usr/bin/env python3
"""Offline Compose safety checks. Synthetic image references; no production access."""

import json
import os
import re
import subprocess
from pathlib import Path


root = Path(__file__).resolve().parent.parent
compose_file = root / "docker-compose.production.yml"
source = compose_file.read_text(encoding="utf-8")
assert "coolify" not in source.lower()
assert "/etc/buildkart/" not in source
assert "staging.pinakaplay.cloud" not in source
assert "build:" not in source

environ = os.environ.copy()
for image_var in set(re.findall(r"\$\{(PROD_[A-Z_]+_IMAGE):\?", source)):
    environ[image_var] = "registry.invalid/bazarbee-test@sha256:" + "0" * 64
environ["PROD_FLUTTER_WEB_DIR"] = "/opt/bazarbee-production/artifacts/flutter/test/web"
environ["PROD_OPS_TOTP_GATE"] = "enforce"

result = subprocess.run(
    [
        "docker", "compose", "-f", str(compose_file), "--profile", "migration", "config",
        "--no-env-resolution", "--no-path-resolution", "--format", "json",
    ],
    check=True, capture_output=True, text=True, env=environ,
)
project = json.loads(result.stdout)
assert project["name"] == "bazarbee-production"
services = project["services"]
required = {
    "postgres", "redis", "nats", "medusa-migrate", "medusa-api",
    "medusa-worker", "tryton", "workspace", "cms", "experience-api",
    "event-workers", "web", "flutter", "proxy", "cloudflared",
}
assert set(services) == required
assert all("@sha256:" in service["image"] for service in services.values())
assert all("build" not in service for service in services.values())
for name, service in services.items():
    if name != "flutter":
        assert service.get("env_file"), name
    for entry in service.get("env_file", []):
        assert entry["path"].startswith("/etc/bazarbee-production/secrets/"), (name, entry)
    assert "coolify" not in service.get("networks", {})
    for port in service.get("ports", []):
        assert port["host_ip"] == "127.0.0.1" and port["published"] == "1338"
        assert name == "cms"

for name in ("medusa-api", "medusa-worker", "experience-api", "event-workers", "workspace"):
    assert services[name]["environment"]["BUILDKART_ENVIRONMENT"] == "production"
assert services["experience-api"]["environment"]["PUBLIC_API_BASE_URL"] == "https://api.gobazarbee.com"
assert services["experience-api"]["environment"]["OPS_TOTP_GATE"] == "enforce"
assert "migration" in services["medusa-migrate"]["profiles"]
assert services["proxy"]["networks"].keys() == {"private", "tunnel"}
assert services["cloudflared"]["networks"].keys() == {"tunnel"}
assert services["flutter"]["networks"].keys() == {"tunnel"}
assert "name: buildkart-hosted-pilot" not in source

# A missing image cannot silently resolve to the staging "latest" image.
missing_image = environ.copy()
missing_image.pop("PROD_MEDUSA_IMAGE")
negative = subprocess.run(
    ["docker", "compose", "-f", str(compose_file), "config",
     "--no-env-resolution", "--quiet"],
    capture_output=True, text=True, env=missing_image,
)
assert negative.returncode != 0
assert "PROD_MEDUSA_IMAGE" in negative.stderr

routes = json.loads((root / "production-tunnel-ingress.example.json").read_text(encoding="utf-8"))
assert [(item.get("hostname"), item["service"]) for item in routes["ingress"]] == [
    ("gobazarbee.com", "http://proxy:8080"),
    ("api.gobazarbee.com", "http://proxy:8080"),
    ("ops.gobazarbee.com", "http://proxy:8080"),
    ("app.gobazarbee.com", "http://flutter:80"),
    (None, "http_status:404"),
]
print("PASS isolated project, required services, pinned-image inputs, private ingress")
print("PASS production hostnames, environment, migrations and tunnel route contract")
print("PASS missing image reference fails closed")
