#!/usr/bin/env bash
# One-off, idempotent: give a database a schema owner and leave its runtime role with DML only
# (db-roles.sql). Usage, on the K3s host through the operator path: db-roles.sh portal|web|connect
#
# Prerequisite: Secret <project>-db-owner with keys PASSWORD and DATABASE_URL
# (postgresql://hsulab_<project>_owner:PASSWORD@<project>-postgres:5432/hsulab_<project>; for
# Connect postgres://connect_owner:PASSWORD@portal-postgres:5432/connect?sslmode=disable), created
# without printing the value. The password goes to psql on stdin, never on a command line.
set -euo pipefail
umask 077
project=${1:-}
ns=hsulab-production
case $project in
  portal | web)
    pod=$project-postgres-0
    db=hsulab_$project
    app=${db}_app
    # The image's POSTGRES_USER (render.mjs): a superuser reached over the pod's local socket.
    superuser=hsulab_$project
    ;;
  connect)
    # Connect's database lives on the Portal instance; its runtime role is `connect`
    # (connect-db-bootstrap.sh), the URL in connect-runtime keeps working unchanged.
    pod=portal-postgres-0
    db=connect
    app=connect
    superuser=hsulab_portal
    ;;
  *) echo "usage: $0 portal|web|connect" >&2; exit 2 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
pw=$(sudo -n kubectl -n "$ns" get secret "$project-db-owner" -o jsonpath='{.data.PASSWORD}' | base64 -d)
[[ ${#pw} -ge 24 ]] || { echo "$project-db-owner needs a PASSWORD of 24+ characters" >&2; exit 1; }
esc=${pw//\'/\'\'}
unset pw
{
  printf '\\set ON_ERROR_STOP on\n'
  printf "SET hsulab.app_role = '%s';\n" "$app"
  cat "$here/db-roles.sql"
  printf "ALTER ROLE %s PASSWORD '%s';\n" "${db}_owner" "$esc"
  # A summary without secrets: who owns what, and what the runtime role may do.
  cat <<SQL
SELECT pg_get_userbyid(relowner) AS owner, count(*) AS relations
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' GROUP BY 1 ORDER BY 1;
SELECT has_schema_privilege('$app', 'public', 'CREATE') AS app_can_create,
       has_database_privilege('$app', '$db', 'CREATE') AS app_can_create_schema,
       pg_get_userbyid(datdba) AS database_owner
  FROM pg_database WHERE datname = '$db';
SQL
} | sudo -n kubectl -n "$ns" exec -i "$pod" -- psql -X -q -U "$superuser" -d "$db" -f -
unset esc
echo "$db: owner ${db}_owner, runtime $app has DML only (password not printed)"
