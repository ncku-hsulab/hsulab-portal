#!/usr/bin/env bash
# One-off, idempotent: give a database a schema owner and leave its runtime role with DML only
# (db-roles.sql). Usage, on the K3s host through the operator path: db-roles.sh portal|web
#
# Prerequisite: Secret <project>-db-owner with keys PASSWORD and DATABASE_URL
# (postgresql://hsulab_<project>_owner:PASSWORD@<project>-postgres:5432/hsulab_<project>), created
# without printing the value. The password goes to psql on stdin, never on a command line.
set -euo pipefail
umask 077
project=${1:-}
[[ $project == portal || $project == web ]] || { echo "usage: $0 portal|web" >&2; exit 2; }
ns=hsulab-production
pod=$project-postgres-0
db=hsulab_$project
# The image's POSTGRES_USER (render.mjs): a superuser reached over the pod's local socket.
superuser=hsulab_$project
here=$(cd "$(dirname "$0")" && pwd)
pw=$(sudo -n kubectl -n "$ns" get secret "$project-db-owner" -o jsonpath='{.data.PASSWORD}' | base64 -d)
[[ ${#pw} -ge 24 ]] || { echo "$project-db-owner needs a PASSWORD of 24+ characters" >&2; exit 1; }
esc=${pw//\'/\'\'}
unset pw
{
  printf '\\set ON_ERROR_STOP on\n'
  cat "$here/db-roles.sql"
  printf "ALTER ROLE %s PASSWORD '%s';\n" "${db}_owner" "$esc"
  # A summary without secrets: who owns what, and what the runtime role may do.
  cat <<SQL
SELECT pg_get_userbyid(relowner) AS owner, count(*) AS relations
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' GROUP BY 1 ORDER BY 1;
SELECT has_schema_privilege('${db}_app', 'public', 'CREATE') AS app_can_create,
       has_database_privilege('${db}_app', '$db', 'CREATE') AS app_can_create_schema,
       pg_get_userbyid(datdba) AS database_owner
  FROM pg_database WHERE datname = '$db';
SQL
} | sudo -n kubectl -n "$ns" exec -i "$pod" -- psql -X -q -U "$superuser" -d "$db" -f -
unset esc
echo "$db: owner ${db}_owner, runtime ${db}_app has DML only (password not printed)"
