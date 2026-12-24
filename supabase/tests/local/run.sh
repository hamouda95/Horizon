#!/usr/bin/env bash
# Rebuilds the database from every committed migration, then runs each SQL test.
# Needs an empty local Postgres (never production): PGHOST, PGPORT, PGUSER, PGPASSWORD.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
run(){ psql -v ON_ERROR_STOP=1 -q "$@"; }
export PGOPTIONS='-c client_min_messages=warning'
run -d postgres -c 'drop database if exists horizon_test' -c 'create database horizon_test'
export PGDATABASE=horizon_test
run -f "$root/supabase/tests/local/stub.sql"
for file in $(ls "$root"/database/applied/*.sql "$root"/supabase/migrations/*.sql | awk -F/ '{print $NF" "$0}' | sort | cut -d' ' -f2); do
 run -f "$file" >/dev/null || { echo "Migration en échec : $(basename "$file")"; exit 1; }
done
echo 'Migrations : base reconstruite'
run -f "$root/supabase/tests/local/sharing-fixtures.sql"
status=0
for file in "$root"/supabase/tests/*.sql; do
 if run -f "$file" >/dev/null; then echo "ok     $(basename "$file")"; else echo "ÉCHEC  $(basename "$file")"; status=1; fi
done
exit $status
