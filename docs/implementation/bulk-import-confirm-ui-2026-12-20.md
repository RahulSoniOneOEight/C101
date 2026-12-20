# Bulk product import UI: confirmation dialog + done indicator — 20 Dec 2026

Status: **deployed live.** Admin import screen (`/dashboard/products/import`) now makes the
Validate → Apply distinction explicit and confirms completion visually.

## Change

`services/backend/apps/admin/src/routes/products/import/page.tsx`:

- **Confirmation popup** — clicking **Import / update N rows** opens a modal dialog
  (`Confirm import / update`) showing the ready-row count, filename, skipped-failed count and the
  warning that Validate has not saved anything yet. Buttons: **Cancel** / **✓ Yes, import / update
  N rows**. The apply request is sent only after confirmation.
- **“Not saved yet” state** — after Validate with ready rows, an orange badge
  `Validated — not saved yet` plus helper text shows the ready count and prompts the operator to
  click Import/update and confirm. Zero-ready validation shows a red `✗ Not valid` banner.
- **Saved / done tick** — after Apply succeeds, the Results header shows a green
  `✓ Applied` / `✓ Done — saved` badge, the action button reads `✓ Done`, and a banner reports
  created / updated / skipped counts with the save time (`saved at ...`). The changes are live.
- Uploading a new CSV or changing local media resets the validation/applied indicators and closes
  the confirmation dialog.
- Added `data-testid` hooks: `import-apply`, `import-confirm-dialog`, `import-confirm-apply`,
  `import-validate-status`, `import-done-status`.

## Verification

- Admin typecheck `tsc -b`: pass; admin tests: **25 pass, 0 fail**.
- Admin production build: pass (`mercur-admin-BSRj4-LJ.js` / 8,523 kB in container build log).
- Deployed admin bundle contains `Confirm import / update`, `import-confirm-dialog`,
  `Validated`, `Not saved yet` strings.

## Production deployment

- Commit `d5a6e6a02f3c940045588cb1d792ff6ab4ac8538`.
- Image `bazarbee-prod-medusa:d5a6e6a0-importconfirm` (pin guard OK); `medusa-api` healthy,
  `medusa-worker` running; Experience API `15c5bd7f-coddefault`, Web `f5aefb23-fulfil` unchanged.
- Env backup `.env.bak-importconfirm-20261220T125432Z`; DB backup
  `backups/buildkart-before-importconfirm-20261220T125432Z.dump`.
- Previous Medusa pin (rollback): `bazarbee-prod-medusa:454ad93a-bulkprice`.
- Public health `https://api.gobazarbee.com/health` → 200.

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-importconfirm-20261220T125432Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  medusa-api medusa-worker
```

## Not claimed

- Browser click-through behind Cloudflare Access was not automated by the agent; the UI was
  verified by typecheck, production build, bundle string checks and deployment health. The
  requester should hard-refresh the import page to load the new admin bundle.
