# 應用程式 DB 角色降權 runbook（B2／B3）

- 狀態：**已在本機演練，尚未在正式環境執行。** 正式 DB 沒有建立任何角色。
- 使用者已核准方向：「改，配合下次發布」。實際切換的時間由主 session 安排。
- 目標：應用程式改用非 superuser 的角色。這個角色擁有 app DB 與 `public` schema 的所有物件，所以 Prisma migration 照常能跑。superuser 只保留給備份、還原與維運。

## 1. 現況（2026-11-28 唯讀查詢）

| 叢集 | superuser | 應用程式目前使用 | `public` 物件擁有者 | 其他 |
|---|---|---|---|---|
| `web-postgres-0` | `hsulab_web`（oid 10，initdb 建立） | `hsulab_web` | 全部是 `hsulab_web`（34 表、87 索引、15 型別） | `umami` 角色擁有 `umami` schema，連同一個 DB `hsulab_web`；extension `plpgsql`、`btree_gist`、`pgcrypto` 由 `hsulab_web` 擁有 |
| `portal-postgres-0` | `hsulab_bootstrap`（**oid 10**，initdb 建立）、`hsulab_portal`（後來建立的 superuser） | `hsulab_portal` | 混合：`hsulab_bootstrap` 有 42 表、94 索引、1 序列、12 型別、1 函式；`hsulab_portal` 有 12 表、27 索引、6 型別 | 有 11 個 trigger；DB `hsulab_portal` 的 owner 是 `hsulab_portal`，`postgres` DB 的 owner 是 `hsulab_bootstrap` |

**關於 `hsulab_bootstrap`：它不是做到一半的降權。**
- 它是 oid 10，也就是 Portal 叢集 initdb 時的 bootstrap superuser。
- 較舊的表都是由它建立的。後來 StatefulSet 的 `POSTGRES_USER` 改成 `hsulab_portal`，另外建了一個 superuser，較新的 migration 物件就由 `hsulab_portal` 擁有。
- 兩個角色都是 superuser，沒有任何非 superuser 的 app 角色。所以 Portal 要把**兩個擁有者**的物件都轉給新角色。

## 2. 設計

- 新角色：
  - Web：`hsulab_web_app`。
  - Portal：`hsulab_portal_app`。
  - 屬性：`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 50`。
- 新角色成為 app DB 的 owner。`public` schema 的 owner 是 `pg_database_owner`，會自動跟著 DB owner 轉移。`public` 內所有非 extension 的表、序列、型別與函式也都轉給新角色。
- 之後 migration 建立的物件，自然由新角色擁有。
- extension 留在 superuser 名下。新角色身為 DB owner，可以建立 trusted extension（例如 `pgcrypto`），`CREATE EXTENSION IF NOT EXISTS` 不會失敗；但無法建立 untrusted extension。
- superuser（`hsulab_web`、`hsulab_portal`、`hsulab_bootstrap`）保持不變，繼續用於：
  - postgres 容器的 `POSTGRES_USER`。
  - 備份：`backup-job.sh` 以 `-U <db 名稱>` 執行 pg_dump，用的是 `infra.{WEB,PORTAL}_DB_PASSWORD`。
  - 還原：`restore-migration.sh`。
  - 維運。
- `CONNECT` 仍授予 `PUBLIC`。若改成撤銷，Web 的 `umami` 就連不上了。

## 3. SQL（`app-role.sql`，可重複執行）

以 superuser 身分執行，連到 app DB：

```sql
-- Usage: psql -v ON_ERROR_STOP=1 -v app=<role> -v old_owners='<role1>,<role2>' -d <app db>
-- Run as a superuser, connected to the application database. Idempotent.
-- Password is set separately (see below), never in this file.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('hsulab.app', :'app', true), set_config('hsulab.old', :'old_owners', true);
DO $$
DECLARE
  app  text := current_setting('hsulab.app');
  old  text[] := string_to_array(current_setting('hsulab.old'), ',');
  obj  record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 50', app);
  ELSE
    EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT', app);
  END IF;

  EXECUTE format('ALTER DATABASE %I OWNER TO %I', current_database(), app);
  -- public is owned by pg_database_owner (PG 15+), so it follows the database owner.

  FOR obj IN
    SELECT c.oid::regclass AS name, c.relkind FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S')
      AND pg_get_userbyid(c.relowner) = ANY (old)
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
      AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('a','i')))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I',
      CASE obj.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
      obj.name, app);
  END LOOP;

  FOR obj IN
    SELECT t.oid::regtype AS name, t.typtype FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e','d','c')
      AND (t.typrelid = 0 OR (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
      AND pg_get_userbyid(t.typowner) = ANY (old)
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I', CASE obj.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, obj.name, app);
  END LOOP;

  FOR obj IN
    SELECT p.oid::regprocedure AS name, p.prokind FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND pg_get_userbyid(p.proowner) = ANY (old)
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I', CASE obj.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, obj.name, app);
  END LOOP;
END $$;
-- CONNECT stays granted to PUBLIC: umami (web) connects to the same database with its own role.
COMMIT;
```

各叢集的參數：

| 叢集 | `app` | `old_owners` |
|---|---|---|
| web | `hsulab_web_app` | `hsulab_web` |
| portal | `hsulab_portal_app` | `hsulab_bootstrap,hsulab_portal` |

驗證查詢（唯讀）：

```sql
BEGIN READ ONLY;
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = :'app';
SELECT datname, pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database();
SELECT count(*) AS not_app_owned FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S') AND pg_get_userbyid(c.relowner) <> :'app'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=c.oid AND d.deptype='e');   -- 必須是 0
ROLLBACK;
```

## 4. 演練紀錄（2026-11-28，本機，不碰正式資料）

**準備**
- 從正式環境唯讀取得 `pg_dump --schema-only`，以及 `_prisma_migrations` 這張表的資料（只有 migration 名稱與 checksum，不含個資）。
- 在本機的 `postgres:17`（17.11，與正式環境同版）容器裡重建角色與 owner 配置，並確認擁有者分佈與正式環境一致：
  - web：`hsulab_web` 有 34 表、87 索引。
  - portal：`hsulab_bootstrap` 有 42 表、94 索引、1 序列；`hsulab_portal` 有 12 表、27 索引。
- 選擇本機演練、不在正式 Pod 裡建立複本，原因是複本會在正式 instance 上寫入，也會複製個資。

**執行 `app-role.sql` 的結果**
- 兩個 DB 都成功。重跑一次也成功（可重複執行）。
- 驗證查詢：
  - `not_app_owned = 0`。
  - web 的 `public`：`hsulab_web_app` 擁有 34 表、87 索引。
  - portal 的 `public`：`hsulab_portal_app` 擁有 54 表、121 索引、1 序列。
  - DB owner 都已改成新角色。

**以新角色登入（密碼驗證）後的實測**
- 真實 migration：
  - Web 待套用的 `202611280006_identity_revoked`：`ALTER TABLE` 成功。
  - Portal 待套用的 `202611280003_email_challenge_purpose`：`CREATE TYPE` 與 `ALTER TABLE` 都成功。
- 允許的操作，兩個 DB 都成功：
  - 對既有表做 SELECT。
  - `ALTER TABLE ADD/DROP COLUMN`、`CREATE INDEX`。
  - `CREATE TYPE … ENUM`、`ALTER TYPE ADD VALUE`、`CREATE TABLE`。
  - INSERT、UPDATE、DELETE。
  - `CREATE EXTENSION IF NOT EXISTS pgcrypto`：在 Portal 會實際建立，因為 pgcrypto 是 trusted extension，DB owner 可以建立。
- 拒絕的操作，兩個 DB 都被擋下：

| 操作 | 結果 |
|---|---|
| `CREATE EXTENSION file_fdw`／`dblink` | permission denied（Must be superuser） |
| `COPY … TO PROGRAM 'id'` | permission denied（需 `pg_execute_server_program`） |
| `COPY … FROM '/etc/passwd'` | permission denied（需 `pg_read_server_files`） |
| `pg_read_file('/etc/passwd')` | permission denied |
| `ALTER SYSTEM SET log_statement` | permission denied |
| `CREATE ROLE … SUPERUSER` | permission denied |
| `CREATE DATABASE` | permission denied |
| `SET session_replication_role` | permission denied |

**其他確認**
- `umami` 角色仍能連 `hsulab_web` 並查 `umami.website`。
- 以 superuser `pg_dump -Fc` 加 `pg_restore` 還原到新 DB 後，`public` 的 121 個物件仍由 `hsulab_web_app` 擁有。所以備份與還原流程不用改。
- 演練容器已刪除。

## 5. 正式切換程序（尚未執行，需使用者確認時間）

在 `ssh hsulab-k3s` 上以 root（`sudo -i`）執行，全程 `umask 077`，不要 `set -x`。下面以 web 為例；Portal 把變數換成 `project=portal app=hsulab_portal_app secret=portal-runtime old=hsulab_bootstrap,hsulab_portal`。

### 5.1 會變動的東西（只列名稱）

| 物件 | 變動 |
|---|---|
| `web-postgres-0` 的 DB `hsulab_web` | 新增角色 `hsulab_web_app`；DB 與 `public` 物件的 owner 改成它 |
| `portal-postgres-0` 的 DB `hsulab_portal` | 新增角色 `hsulab_portal_app`；擁有者轉移同上 |
| Secret `web-runtime` | key `DATABASE_URL`：只改 userinfo（使用者與密碼），host、port、DB、query 不變 |
| Secret `portal-runtime` | key `DATABASE_URL`：同上 |

以下**不變**：
- `infra.WEB_DB_PASSWORD`、`infra.PORTAL_DB_PASSWORD`：superuser 密碼，給 postgres 容器與備份 CronJob 使用。
- `umami-runtime`。
- StatefulSet 的 `POSTGRES_USER`。

使用 `DATABASE_URL` 的 workload：
- web：`web` app、`booking-expiry`。
- portal：`portal` 的 api 與 inventory。
- release 的 plan Job 與 migration Job：每次發布時從 Secret 讀取，切換後自動改用新角色。

### 5.2 步驟

**步驟 0：發布前，可在線上執行**

這一步不影響服務：舊的 superuser 連線仍能存取所有物件。

```sh
ns=hsulab-production project=web app=hsulab_web_app secret=web-runtime old=hsulab_web
kubectl -n $ns exec -i $project-postgres-0 -- sh -c \
  "psql -X -v ON_ERROR_STOP=1 -v app=$app -v old_owners=$old -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\"" < app-role.sql
```

**步驟 1：設定新角色的密碼**

密碼只經 stdin 傳遞，不放在命令列。執行前先確認 `SHOW log_statement` 是 `none`；2026-11-28 查過，兩個叢集都是 `none`。

```sh
umask 077
pwfile=$(mktemp /run/dbrole.XXXXXX)
openssl rand -hex 32 > "$pwfile"
printf "ALTER ROLE %s PASSWORD '%s';\n" "$app" "$(cat "$pwfile")" | \
  kubectl -n $ns exec -i $project-postgres-0 -- sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

**步驟 2：備份 Secret，產生新的 `DATABASE_URL`**

- 備份檔供 rollback 使用，權限 root 600。
- 新值寫入暫存檔，不經過命令列參數。

```sh
backup=/opt/hsulab/state/$secret.pre-dbrole-$(date +%Y%m%d%H%M).json
kubectl -n $ns get secret $secret -o json > "$backup"
patch=$(mktemp /run/dbrole-patch.XXXXXX)
OLD_URL_B64=$(jq -r '.data.DATABASE_URL' "$backup") APP="$app" PWFILE="$pwfile" python3 - > "$patch" <<'PY'
import base64, json, os, urllib.parse as u
url = u.urlsplit(base64.b64decode(os.environ["OLD_URL_B64"]).decode())
pw = open(os.environ["PWFILE"]).read().strip()
host = url.hostname + (f":{url.port}" if url.port else "")
new = u.urlunsplit((url.scheme, f"{u.quote(os.environ['APP'])}:{u.quote(pw)}@{host}", url.path, url.query, url.fragment))
print(json.dumps({"data": {"DATABASE_URL": base64.b64encode(new.encode()).decode()}}))
PY
```

**步驟 3：切換**

這一步是正式切換，請和發布一起安排。

```sh
kubectl -n $ns patch secret $secret --type merge --patch-file "$patch"
shred -u "$patch" "$pwfile"
kubectl -n $ns rollout restart deploy/web deploy/booking-expiry     # portal: deploy/portal
kubectl -n $ns rollout status deploy/web --timeout=5m               # portal: deploy/portal
```

**步驟 4：驗證**

```sh
kubectl -n $ns exec -i $project-postgres-0 -- sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
BEGIN READ ONLY;
SELECT usename, count(*) FROM pg_stat_activity WHERE backend_type='client backend' GROUP BY 1;
ROLLBACK;
SQL
curl -fsS https://hsulab.net/healthz     # portal: https://portal.hsulab.net/health
```
- 預期 app 連線全部是 `hsulab_web_app`。若出現 superuser，只能是 psql 或備份工作的連線。
- 下一次發布時，確認 migration Job 成功。也可以在發布前先手動跑一次 plan Job。

### 5.3 備份工作

不需要更動：`backup-job.sh` 仍以 superuser（`-U "$db"`，密碼來自 `infra`）執行 pg_dump，可以讀取所有物件。dump 裡保留新角色的擁有權，用 `restore-migration.sh` 還原到同一叢集時，擁有權不變。

如果要還原到**新叢集**，必須先建立 `hsulab_*_app` 角色，否則 `pg_restore` 在 `ALTER … OWNER TO` 會失敗（`--exit-on-error`）。請把這一點補進 `restore-migration.sh` 或 README。

### 5.4 Rollback

**只回退連線（最快）**

擁有權不必回退，superuser 不受物件擁有者限制。

```sh
jq '{data:{DATABASE_URL:.data.DATABASE_URL}}' "$backup" > /run/rb.json
kubectl -n $ns patch secret $secret --type merge --patch-file /run/rb.json
shred -u /run/rb.json
kubectl -n $ns rollout restart deploy/web deploy/booking-expiry
```

**完整回退（必要時）**

以 superuser 在 app DB 執行：

```sql
REASSIGN OWNED BY hsulab_web_app TO hsulab_web;   -- 連同 DB owner 一併還原
DROP OWNED BY hsulab_web_app;
DROP ROLE hsulab_web_app;
```

Portal 原本是兩個擁有者混合。完整回退時，所有物件會歸給 `hsulab_portal`，功能上等價。

## 6. 後續（另需決定，不在本次範圍）

- `deploy/k8s/render.mjs:148-169` 與 `deploy/nas/infra.env.example`：在初始 manifest 與文件中加入 app 角色；新叢集初始化時就建立它。
- 縮小 superuser 的存取範圍：例如 Portal 的 `hsulab_portal` 改成非 superuser，或用 `pg_hba` 限制 superuser 只能從 local 與備份 Pod 連入；備份改用 `pg_read_all_data` 角色。
- 整合測試：以 runtime 帳號執行 `SELECT rolsuper FROM pg_roles WHERE rolname = current_user`，結果必須是 false。
