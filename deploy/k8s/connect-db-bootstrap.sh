#!/usr/bin/env bash
# Idempotent: creates the `connect` role and database on the existing Portal PostgreSQL instance.
# Run on the K3s host through the operator path (sudo kubectl). It reads CONNECT_DB_PASSWORD from
# the connect-runtime Secret and never prints it; the SQL, including the password, is sent to
# psql through stdin so it never appears in a process argument list. Then run `db-roles.sh connect`:
# migrations run as connect_owner, and `connect` keeps DML only.
set -euo pipefail
umask 077
ns=hsulab-production
pod=$(sudo -n kubectl -n "$ns" get cluster.postgresql.cnpg.io pg-portal -o jsonpath='{.status.currentPrimary}')
pw=$(sudo -n kubectl -n "$ns" get secret connect-runtime -o jsonpath='{.data.CONNECT_DB_PASSWORD}' | base64 -d)
[[ -n $pw ]] || { echo "connect-runtime is missing CONNECT_DB_PASSWORD" >&2; exit 1; }
# Single quotes doubled for SQL string literals.
esc=${pw//\'/\'\'}
unset pw
{
cat <<SQL
\set ON_ERROR_STOP on
SELECT format('CREATE ROLE connect LOGIN PASSWORD %L', '$esc')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'connect') \gexec
SELECT format('ALTER ROLE connect WITH LOGIN PASSWORD %L', '$esc') \gexec
ALTER ROLE connect WITH CONNECTION LIMIT 20;
ALTER ROLE connect SET statement_timeout = '5s';
SELECT 'CREATE DATABASE connect OWNER connect'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'connect') \gexec
-- After the role split (db-roles.sh connect) connect_owner owns the database; a rerun keeps that.
SELECT 'ALTER DATABASE connect OWNER TO connect'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'connect_owner') \gexec
REVOKE ALL ON DATABASE connect FROM PUBLIC;
SQL
} | sudo -n kubectl -n "$ns" exec -i "$pod" -c postgres -- psql -v ON_ERROR_STOP=1 -X -q -U postgres -d postgres -f -
unset esc
echo "connect role and database are ready (password not printed)"
