-- Schema owner and runtime role, one database at a time (infra audit 2026-12-09 H3).
--
-- Run as a superuser while connected to the application database (hsulab_portal, hsulab_web or
-- Connect's connect); db-roles.sh does that and sets the owner's password. Idempotent: a second run
-- changes nothing, and it repairs ownership if an object was ever created by the runtime role.
--
--   <db>_owner  owns the database, its schemas and every object in them. It logs in only for
--               migrations (receive-release.sh and connect-release.sh run them with the
--               <project>-db-owner Secret).
--   <db>_app    the serving pods' role (DATABASE_URL in <project>-runtime): CONNECT and TEMP,
--               SELECT/INSERT/UPDATE/DELETE on tables, sequence use and function EXECUTE. No DDL:
--               it cannot create, alter or drop objects, disable triggers or TRUNCATE, so SQL
--               injection or code execution in the app cannot remove the audit and guard triggers.
--
-- Nothing else may connect to the database: every database grant other than the two roles' and
-- hsulab_monitor's CONNECT is revoked, PUBLIC's included (so Connect's role cannot open the
-- Portal database). Superusers are unaffected.
--
-- Only the two roles' objects are taken over. A schema owned by any other non-superuser role
-- (another service's data) stops the run before anything changes: on 2026-12-09 this script took
-- the `umami` schema inside hsulab_web away from Umami. Umami now has its own database
-- (hsulab_umami, owned by `umami`), which this script refuses like any other database not listed.
--
-- A runtime role with another name is set first in the session: Connect's is `connect`
-- (SET hsulab.app_role = 'connect'; db-roles.sh connect does it).
BEGIN;

DO $roles$
DECLARE
  db text := current_database();
  app text := coalesce(nullif(current_setting('hsulab.app_role', true), ''), current_database() || '_app');
  owner text := current_database() || '_owner';
  schema_name text;
  relation record;
  grantee text;
BEGIN
  IF db NOT IN ('hsulab_portal', 'hsulab_web', 'connect') AND db NOT LIKE 'hsulab\_dbroles\_check\_%' THEN
    RAISE EXCEPTION 'db-roles.sql: unexpected database %', db;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'db-roles.sql: runtime role % does not exist', app;
  END IF;
  SELECT string_agg(format('%s (%s)', n.nspname, r.rolname), ', ' ORDER BY n.nspname) INTO schema_name
    FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
   WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
     AND r.rolname NOT IN (app, owner, 'pg_database_owner') AND NOT r.rolsuper;
  IF schema_name IS NOT NULL THEN
    RAISE EXCEPTION 'db-roles.sql: % has schemas owned by another role: %; move them to their own database first',
      db, schema_name;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = owner) THEN
    EXECUTE format('CREATE ROLE %I LOGIN', owner);
  END IF;
  EXECUTE format(
    'ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5',
    owner
  );
  EXECUTE format(
    'ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
    app
  );
  -- Neither role may act as the other.
  IF pg_has_role(app, owner, 'MEMBER') THEN
    EXECUTE format('REVOKE %I FROM %I', owner, app);
  END IF;
  IF pg_has_role(owner, app, 'MEMBER') THEN
    EXECUTE format('REVOKE %I FROM %I', app, owner);
  END IF;

  -- The database and everything the runtime role owns in it (tables, sequences, functions,
  -- types, schemas, extensions) move to the owner.
  EXECUTE format('REASSIGN OWNED BY %I TO %I', app, owner);
  EXECUTE format('ALTER DATABASE %I OWNER TO %I', db, owner);

  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', db);
  FOR grantee IN
    SELECT DISTINCT r.rolname
      FROM pg_database d, aclexplode(d.datacl) a JOIN pg_roles r ON r.oid = a.grantee
     WHERE d.datname = db AND r.rolname NOT IN (app, owner, 'hsulab_monitor') AND NOT r.rolsuper
  LOOP
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM %I', db, grantee);
  END LOOP;
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM %I', db, app);
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO %I', db, app);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hsulab_monitor') THEN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO hsulab_monitor', db);
  END IF;

  FOR schema_name IN
    SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO %I', schema_name, owner);
    -- Only the owner creates objects. USAGE stays (the metrics role reads pg_stat_statements).
    EXECUTE format('REVOKE CREATE ON SCHEMA %I FROM PUBLIC', schema_name);
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM %I', schema_name, app);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', schema_name, app);
    EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA %I TO %I', schema_name, app);

    -- What later migrations create (as the owner) gets the same grants as below.
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
      owner, schema_name, app
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I',
      owner, schema_name, app
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT EXECUTE ON FUNCTIONS TO %I',
      owner, schema_name, app
    );
  END LOOP;

  -- The application's own relations (extension objects such as pg_stat_statements keep theirs).
  FOR relation IN
    SELECT c.oid::regclass AS name, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = owner)
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM %I', relation.name, app);
    IF relation.relkind = 'S' THEN
      EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %s TO %I', relation.name, app);
    ELSIF relation.relkind = 'm' THEN
      EXECUTE format('GRANT SELECT ON %s TO %I', relation.name, app);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO %I', relation.name, app);
    END IF;
  END LOOP;
END
$roles$;

COMMIT;
