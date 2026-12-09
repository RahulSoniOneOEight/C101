#!/usr/bin/env sh
set -e

DB_NAME="${TRYTOND_DB_NAME:-buildkart_tryton}"
MODULES="${TRYTOND_MODULES:-res,company,country,currency,party,product,account,account_invoice,account_payment,account_statement,account_stock_continental,account_dunning,purchase,purchase_request,stock,stock_supply,sale,product_cost_fifo}"
PGHOST="${PGHOST:-postgres}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-buildkart}"
export PGPASSWORD="${PGPASSWORD:-buildkart}"

echo "Ensuring Tryton database '${DB_NAME}' exists"
if psql -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d postgres -tAc \
     "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'" | grep -q 1; then
  echo "Database '${DB_NAME}' already exists"
else
  createdb -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" "${DB_NAME}"
  echo "Database '${DB_NAME}' created"
fi

echo "Initialising Tryton database '${DB_NAME}' with modules: ${MODULES}"
# The first update initialises the database and sets the admin password.
printf '%s\n' "${TRYTOND_ADMIN_PASSWORD:-buildkart-staging-admin}" > /tmp/admin_pass
# `-u` activates/updates the business modules and initialises an empty database.
MODULE_ARGS="$(printf '%s' "${MODULES}" | tr ',' ' ')"
TRYTONPASSFILE=/tmp/admin_pass trytond-admin -c "${TRYTOND_CONFIG}" -d "${DB_NAME}" -u ${MODULE_ARGS} \
  --activate-dependencies --email "${TRYTOND_ADMIN_EMAIL:-admin@example.invalid}" -vv
# Refresh the module list after the database exists so newly baked modules are discoverable.
trytond-admin -c "${TRYTOND_CONFIG}" -d "${DB_NAME}" -m -vv

# Activate the custom reference module separately. Loading it in the initial
# module graph can reorder Tryton's company/res setup on a fresh database.
trytond-admin -c "${TRYTOND_CONFIG}" -d "${DB_NAME}" -u bazarbee \
  --activate-dependencies --email "${TRYTOND_ADMIN_EMAIL:-admin@example.invalid}" -vv

if [ "${TRYTON_APPLY_IDEMPOTENCY_INDEXES:-0}" = "1" ]; then
  echo "Applying BazarBee posting idempotency indexes"
  psql -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${DB_NAME}" \
    -f /opt/tryton/scripts/idempotency.sql
fi

echo "Setting admin password"
printf '%s\n' "${TRYTOND_ADMIN_PASSWORD:-buildkart-staging-admin}" > /tmp/admin_pass
TRYTONPASSFILE=/tmp/admin_pass trytond-admin -c "${TRYTOND_CONFIG}" -d "${DB_NAME}" -p -vv

echo "Starting Tryton server"
exec trytond -c "${TRYTOND_CONFIG}" --logconf /etc/tryton/trytond_log.conf
