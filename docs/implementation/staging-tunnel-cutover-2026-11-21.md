# Staging ingress migration: preflight, controlled cutover and rollback

Status: **staging API and Flutter ingress switched on 2026-11-21**; observation
and independent recovery checks remain open. Production endpoints, zone and
data remain untouched. Lane E because this ingress work prepares the governed
release; apply only to staging until `D-020-12`.

## Verified preflight (2026-11-21)

- Tunnel configuration version 4 has only `ops-staging.pinakaplay.cloud` and
  `staging.pinakaplay.cloud`, both routed to staging `proxy:8080`, then a 404
  catch-all. Those hosts have proxied tunnel DNS records.
- `api-staging.pinakaplay.cloud` and `app-staging.pinakaplay.cloud` are DNS-only A
  records for the VPS. The API goes through Coolify/Traefik to staging nginx;
  Flutter is a standalone nginx container reachable only on the `coolify`
  Docker network. The cloudflared container is on the separate `tunnel` network.
- `coolify.pinakaplay.cloud` also resolves directly to the VPS. Its UI answered
  externally on port 8000. Ports 6001, 6002 and 8080 are published, UFW is
  inactive, and effective SSH configuration permits root/password login.
- At this preflight, nightly encrypted database dumps succeeded locally, but
  the inspected job did not upload off-host. Later on 2026-11-21, a one-time
  encrypted D: copy and **one-database** isolated restore were recorded; this
  does not establish automated backup or full recovery.
- The old Traefik dynamic file still mentions `gobazarbee.com`; do not remove it
  without checking for unintended host routing. Never aim it at production.

## Sequence (requires a maintenance owner and tested rollback)

1. Confirm an offsite encrypted backup and isolated restore for the staging
   databases and stateful volumes. Confirm provider console access plus a second
   tested administrator login before changing host networking or SSH.
2. Save the current tunnel configuration version and the two DNS record IDs.
   Inventory all Traefik routes, including the Coolify UI and any unrelated
   websites. Record public health and checkout-path baseline.
3. Add a **declarative staging Flutter static service** on the existing staging
   tunnel network using the approved current static artifact and `flutter-nginx.conf`.
   Do not attach cloudflared to the broad Coolify management network. Validate
   the static bundle, `/health`, `/branding/` and SPA navigation privately.
4. Add tunnel ingress for `api-staging` to the existing staging proxy and
   `app-staging` to the isolated static service, ahead of the 404 catch-all.
   Do not remove existing ingress or restart the staging APIs.
5. Switch only the `api-staging` A record to a proxied tunnel CNAME; verify
   `/health`, CORS, checkout and signed webhook paths. Keep the old origin route
   available for a quick DNS rollback if needed.
6. Switch only the `app-staging` A record; verify Flutter loads, browser calls
   target the staging API, product imagery/CORS work, and SPA deep links survive
   refresh. Recheck ops Access/TOTP and the Next.js staging host.
7. Observe an agreed window. Then decide the *separate* Coolify retirement:
   the Coolify UI and any remaining Traefik routes need a protected replacement
   or explicit decommission approval. Restrict management ports using provider
   firewall and/or loopback Docker bindings (UFW alone may not block Docker
   published ports). Confirm SSH and provider-console access before changing
   SSH/firewall settings.
8. Only after **all** host routes have safe alternatives, consider closing
   origin 80/443. Do not delete Coolify/Traefik or staging volumes as part of
   the DNS switch.

## Rollback and checks

- If either tunnel route fails, restore that hostname's original DNS-only A
  record to the VPS and the previous tunnel config version; retain Traefik
  throughout the observation window.
- Check external status, authenticated operator access, browser CORS/assets and
  API logs after each individual change. Record DNS IDs, config versions,
  timings, failures and the restored state.
- Do not move `gobazarbee.com` or any production assets as part of this plan.

## Staging execution evidence (2026-11-21, checked through 18:05 UTC)

- Backup preflight: twelve encrypted staging archives (~230 MiB) were copied
  to `D:\BazarBee-staging-backups\offsite-20261121T174235Z`; all twelve
  matched SHA-256 checksums. Five database dumps and seven tar indexes could
  be decrypted. Only `buildkart_experience` was fully restored in a scratch
  database (37 public tables). Redis/NATS consistency and complete media and
  database rebuilds remain **unproven**. The key is not in the D: archive
  directory; a separate Windows-user-protected copy exists on C:. External key
  escrow was stated by the requester but cannot be verified here.
- An isolated staging-only static service was deployed from
  `services/hosted/docker-compose.staging-flutter-tunnel.yml` to
  `/opt/buildkart-flutter/tunnel/`. It mounts the existing Flutter artifact
  read-only, uses only `buildkart-hosted-pilot_tunnel`, publishes no host port,
  and was healthy with `nginx -t` passing. The old `buildkart-flutter` container
  remains on Coolify for rollback. No images were rebuilt.
- The existing staging tunnel went from configuration version **4** to **8**:
  temporary API/Flutter canaries were tested and removed, then the real API
  and Flutter ingress routes were added. Final rules are `ops-staging` and
  `staging` to the existing staging proxy, `api-staging` to that proxy,
  `app-staging` to the isolated Flutter service, and the original 404
  catch-all. No production hostname was added to this tunnel.
- In the `pinakaplay.cloud` zone only, the old DNS-only A records
  (`api-staging`: `97593571f9b65c94e494cc1a8a5605fc`;
  `app-staging`: `9d4306874470aebb2899d0de747d5589`) were separately
  replaced with proxied tunnel CNAMEs to
  `5f501407-06a2-4f54-9e35-7362705285d7.cfargotunnel.com`.
  Current record IDs: `api-staging` `5d954803de02c167af7d06bc1083a365`;
  `app-staging` `b680b25fe27285e060fb5603d552f183`. Public resolvers
  `1.1.1.1` and `8.8.8.8` returned Cloudflare addresses for both. DNS
  propagation was not atomic; one local resolver temporarily cached the old
  origin A after the authoritative change.
- After canary cleanup, external checks through Cloudflare returned API
  `/health`, products and content `200`, and privileged API/ops paths `404`;
  Flutter root, JS, branding and a deep link returned `200`; ops dashboard
  still returned Access `302` and the Next.js staging host `200`. COD and
  Razorpay checkout **CORS preflights** returned `204`, not completed orders
  or signed provider/webhook tests. Direct-to-origin `--resolve` checks still
  returned `200` for both hosts, proving the old ingress path is available.
  A clean headless Chrome/Playwright Flutter browser load requested the
  staging API (`200`) and reported no page/console errors or failed requests;
  the [landing screenshot](staging-tunnel-2026-11-21-home.png) was visually
  reviewed. This is not authenticated UAT.

### Rollback while the original origin remains available

If one hostname fails, roll back **only that record**. In Cloudflare's
`pinakaplay.cloud` DNS, delete its current CNAME ID above and create an
unproxied `A` record with the same hostname and content `89.116.20.164`.
Cloudflare's DNS batch API can group that record's delete and post, but its
distributed propagation is not atomic. Do not edit the other staging
hostname or any production zone. The old Traefik router and Flutter
container are still serving; test them independently with
`curl --resolve hostname:443:89.116.20.164 https://hostname/...`.
Keep the tunnel routes during DNS rollback unless they themselves need
repair. Prior tunnel configuration snapshots are in the local
`C:\Users\LENOVO\AppData\Local\Temp\opencode\staging-tunnel-*.json` files;
do not replay a snapshot over a newer live version without re-reading it.

### Open gates

- No named second SSH administrator was found (`sudo` has no members and no
  `/home/*/.ssh/authorized_keys` was present). The requester reported
  provider-console access, but it was not tested here. **No SSH or firewall
  changes were made**; Coolify/Traefik and origin `80/443` stay available.
- The one-time D: copy is not an automated, alerted backup, and only one of
  five databases was restored. The original plan's complete stateful restore
  prerequisite has **not** been met; do not retire the origin or declare
  recovery readiness on this evidence.
- Set and observe a maintenance-owner window, run named-user checkout,
  authenticated operator and signed webhook UAT, then decide on a separate
  protected replacement for Coolify before touching its published ports.
  `D-020-12` still gates any production provisioning or cutover.
