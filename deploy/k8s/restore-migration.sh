#!/usr/bin/env bash
set -euo pipefail
snapshot=/opt/hsulab/migration-snapshot
[[ -s "$snapshot/web.dump" && -s "$snapshot/portal.dump" ]] || exit 1
(cd "$snapshot" && sha256sum --check SHA256SUMS)
for project in web portal; do
 if [[ $project == web ]]; then db=hsulab_web; else db=hsulab_portal; fi
 # Refuse to overwrite any populated database, even on the newly created namespace.
 tables=$(kubectl -n hsulab-production exec "$project-postgres-0" -- psql -U "$db" -d "$db" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
 [[ $tables == 0 ]] || { echo "$project target is not empty" >&2; exit 1; }
 kubectl -n hsulab-production exec -i "$project-postgres-0" -- pg_restore --clean --if-exists --exit-on-error -U "$db" -d "$db" < "$snapshot/$project.dump"
 kubectl -n hsulab-production exec -i "$project-postgres-0" -- psql -U "$db" -d "$db" -At <<'SQL' > "$snapshot/$project.restored-counts"
SELECT format('SELECT %L, count(*) FROM %I.%I;', tablename, schemaname, tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename;
\gexec
SQL
 cmp "$snapshot/$project.counts" "$snapshot/$project.restored-counts"
 tar -xf "$snapshot/$project-s3.tar" -C "/srv/hsulab-data/$project"
 echo "$project: every public table count and S3 snapshot restored"
done
# HsuLab Connect: its own role and database on the Portal instance. Older archives have no
# connect.dump (the dump is skipped without CONNECT_DB_PASSWORD), so restore only when present.
if [[ -s "$snapshot/connect.dump" ]]; then
 tables=$(kubectl -n hsulab-production exec portal-postgres-0 -- psql -U connect -d connect -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
 [[ $tables == 0 ]] || { echo "connect target is not empty" >&2; exit 1; }
 kubectl -n hsulab-production exec -i portal-postgres-0 -- pg_restore --clean --if-exists --exit-on-error -U connect -d connect < "$snapshot/connect.dump"
 echo "connect: restored from connect.dump (no table-count baseline in this archive)"
else
 echo "connect: connect.dump is not in this archive; Connect database not restored"
fi
kubectl -n hsulab-production scale statefulset web-s3 portal-s3 --replicas=1
kubectl -n hsulab-production rollout status statefulset/web-s3 --timeout=120s
kubectl -n hsulab-production rollout status statefulset/portal-s3 --timeout=120s
kubectl -n hsulab-production scale deployment web portal booking-expiry --replicas=1
kubectl -n hsulab-production rollout status deployment/web --timeout=180s
kubectl -n hsulab-production rollout status deployment/portal --timeout=180s
kubectl -n hsulab-production rollout status deployment/booking-expiry --timeout=90s
