# Single-VPS production bundle (source-only)

`docker-compose.production.yml` is an **undeployed blueprint**, not an authorized
production release. The existing hosted Compose file remains staging-only. Never
point either project at the other's databases, volumes, files, credentials, tunnel,
Cloudflare account or identities. A different Compose project name does not provide
security isolation on a shared Docker host.

## Gate before any production provisioning

`D-020-12` must approve the exact source tag, registry image digests, migrations,
Flutter artifact hash and accepted G1–G8/cross-cutting evidence. The images currently
running on staging are locally rebuilt at different times; do not promote `latest`
or treat local Docker image IDs as the release manifest.

The backend `services/backend/Dockerfile` explicitly builds a staging image and
its dashboards bake `MERCUR_BACKEND_URL` at build time. Produce and rehearse a
production-safe backend image before filling `PROD_MEDUSA_IMAGE`. Review the
production fallbacks in `services/backend/packages/api/medusa-config.ts` and
`services/experience-api/src/config.ts`; no dummy secrets, pilot users, staging
project IDs, URLs, simulated payments or staging-only features may reach the
candidate. Production needs provider payment mode, directory identity, a verified
email sender, separate Cloudflare Access group sync and named Mercur invite account.

## Bundle contract

- Project: `bazarbee-production`. No `coolify` network, Traefik labels, exposed
  public ports or staging environment-file paths.
- All `PROD_*_IMAGE` variables must be **approved registry `@sha256:` references**.
  Do not set them to local `:latest`. Pin base services as well as application images.
- `PROD_FLUTTER_WEB_DIR` must point to an immutable production Flutter Web build
  whose hash is in the release record. Build with the production environment and
  `https://api.gobazarbee.com`, not the staging API. Do not mount
  `/opt/buildkart-flutter/web`, which is a mutable staging directory.
- Create production secrets only after authorization at
  `/etc/bazarbee-production/secrets/` (root-owned, mode `0600`); use unique values
  and back up recovery keys separately. The production Tryton configuration has
  its own path. App databases have a separate PostgreSQL volume; do not restore
  staging customer, order, cart, staff or test-identity rows.
- `PROD_OPS_TOTP_GATE` may be `shadow` **only for a restricted pre-opening
  enrolment rehearsal**. Verify two named superadmins, then set `enforce` before
  public traffic. Sellers remain on Mercur login without app TOTP.
- CMS administration is loopback-only on `127.0.0.1:1338` (staging uses `1337`).
  The CMS upload, Medusa upload and return-evidence volumes require offsite backup.
- Route the four production hosts as in
  `production-tunnel-ingress.example.json`. The operator host additionally needs
  its own Access app, groups, edge-header transform, WAF and TOTP checks.
  Customer web, Flutter and API remain public *through the tunnel*, not Access.
  Test that public catalogue media is not accidentally blocked by operator Access.

The production Compose file is not a deployment instruction. Once the gate is
accepted, run the approved one-shot migrations **deliberately**, before starting
application services. Provision fresh databases, import only approved master data
with cross-service IDs reconciled, and smoke behind restricted access. A dry
Compose parse does **not** verify actual images, secrets, migration safety or
application behavior.

Offline structural QC (uses synthetic image references; no credentials or servers):

```sh
python services/hosted/scripts/production-bundle-test.py
```

During a production incident, revert production image/config while retaining its
canonical database and reconciling external payment effects. **Never** route
production users to the staging database as a rollback.
