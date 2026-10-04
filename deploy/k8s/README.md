# HsuLab K8s production

2026-10-04：正式服務已由 NAS 搬至 PVE `10.70.1.10` 的 VM 111，K3s 主機 `10.70.50.1`（k8s-control-plane）。Portal API 保持 Node 24.20.0，網站保持 Bun 1.3.14；兩個 repo 都保留 Bun lockfile、GitHub hosted runner 和 BuildKit cache。

```mermaid
flowchart LR
  Visitor[訪客] --> CF[Cloudflare]
  CF --> Tunnel[hsulab-nas-tunnel / K8s 兩個 connector]
  Tunnel --> Proxy[各應用的 Traefik sidecar]
  Proxy --> Web[網站 / Bun SSR]
  Proxy --> Portal[Portal / Node API + Dashboard]
  Web --> WebData[網站 PostgreSQL 17 + 私有 RustFS]
  Portal --> PortalData[Portal PostgreSQL 17 + 私有 RustFS]
  WebData --> Backup[加密備份]
  PortalData --> Backup
  Backup --> NAS[NAS / 10.70.0.46]
  Actions[GitHub hosted Actions] --> Access[Access / deploy.hsulab.net]
  Access --> Bridge[NAS 受限 SSH bridge]
  Bridge --> Receiver[K8s 固定專案發佈指令]
```

## 資料與隔離

- Namespace：`hsulab-production`。不修改既有叢集 Traefik、Flux 或其他專案。
- 專用 PVE 256 GB 磁碟：`vm-111-disk-3`，serial `HSULABDATA20261004`。ext4 label `HSULAB_DATA_KEEP`，UUID `e049ea82-2b70-4392-b092-40de11c89ff9`，掛載 `/srv/hsulab-data`。fstab 以 UUID 掛載；不加 nofail，避免資料盤失蹤後寫入 OS disk。
- 五個 local PV/PVC 都有 `do-not-delete` 名稱與 **Retain**，固定 control-plane node affinity。網站與 Portal 各自的 PostgreSQL、S3，以及備份輸出目錄分開。
- PG、S3、應用都只用 ClusterIP；不公開 NodePort、host port 或 S3 console。所有 pod 不掛 service-account token。
- Default-deny ingress/egress。只有本 namespace 的 cloudflared pod 能到代理 8080；其他 pod 即使帶偽造 `CF-Connecting-IP` 也不能直達代理或 app port。Traefik 只信任 pod 來源範圍，應用只信任同 pod 的 loopback 代理，才還原 CF 訪客 IP。
- 原 NAS volumes、資料、migration snapshot 和 Compose 都保留。舊 HsuLab 容器停止，不會繼續寫入。`fastapi-dls` 不改動，已拔磁碟的 apfs-reader 與舊 runner 保持停止。

## Render 與安裝

`render.mjs` 僅產生非秘密資源，要求三個 immutable GHCR digest。輸出 `generated/workloads.json` 不進 Git。Runtime Secret、GHCR readonly pull secret、Tunnel token 分開提供，不由模板產生或印出。

```sh
# 設定 WEB_IMAGE、PORTAL_IMAGE、DASHBOARD_IMAGE 為已核准的 @sha256: 映像後：
mise exec -- node deploy/k8s/render.mjs
kubectl apply --dry-run=server -f deploy/k8s/generated/workloads.json
```

模板刻意將 cloudflared replicas 設為 0，首次部署完成 restore 與入口核對後才設為 2。**不得直接重新套用完整初始模板至運行中的正式環境**：它可能將 connector 停掉或覆寫較新的 release digest。例行發佈使用 release.sh；路由 ConfigMap 變更後重啟对应 deployment。Traefik 使用 `.yaml` 設定且關閉檔案監看，避免既有主機 inotify instance 上限阻止 provider 啟動；重啟時載入已保存設定。[File provider options](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/file/)

`prepare-disk.sh` 只處理指定 serial 的 128/256 GB 新空白磁碟；發現其他 filesystem 或 signature 就拒絕。`restore-migration.sh` 只接受空的目標 schema，核對 checksum、還原兩庫並比較全部 public table 筆數。不要對現在的正式 DB 再執行 restore。

## Actions 發佈

沿用 GitHub environment `nas` 的既有 Access／受限 SSH 秘密；這個 environment 名稱表示 **SSH bridge**，執行與資料主機已是 K8s。兩個 repo 用 `PRODUCTION_DEPLOY_ENABLED=true`，舊 `NAS_DEPLOY_ENABLED=false` 避免舊流程部署。

NAS marker `/volume1/hsulab-services/state/deployment-target` 為 `k8s`。NAS receiver 僅轉送五行版本封包到 CP，兩把不同 key 都強制固定 repo 的 receiver；無一般遠端 shell、任意 manifest 或跨 repo 發佈權限。既有 readonly GHCR pull secret 留在 namespace；Actions 短期 token 不持久化。

1. release.sh 與 Actions 都要求該 commit 的 main push CI 成功。
2. hosted runner 以快取建置，推送 immutable GHCR digest。
3. 固定 receiver 用全域 flock，將該站入口設為維護、停止該專案寫入者。
4. 先將 DB、S3、持久簽署秘密與配置加密存回 NAS，取得 checksum／完整長度及成功回覆後才 migrate。
5. Prisma Job 只取得該專案 DATABASE_URL，失敗不自動重跑或還原 DB。維護保留，先看私有 migration log。
6. 更新 app/dashboard/expiry image、等待 readiness，恢復該站入口，保存 current/previous state。未更新另一個站的路由或資料。

備份沒有取得 NAS 回覆時，因 schema／image 尚未修改，恢復原版本並拒絕發佈；不讓 NAS 備份故障持續阻擋既有服務。migration 開始後的失敗維持維護，不能自動回切 schema。只重跑確認可重試的 deploy job；已失敗的 migration Job 要人工審查，不自動刪除。schema rollback 不是換回舊 image，需依 compatibility、最新資料與備份決定恢復步驟。

## 備份與復原

- 每小時第 17 分 UTC：兩份 PostgreSQL logical dump，目標 DB RPO 一小時。
- 每日 19:10 UTC（台灣次日 03:10）：DB、三個 S3 bucket、runtime secrets、workloads、images。目標檔案 RPO 一天。
- 每次發佈：該專案停止寫入後的完整備份，migration 前必須取得 NAS 回覆。
- AES-256-GCM CMS 加密與 SHA-256 傳輸校驗；NAS forced-command key 只允許有界 store，不允許讀取／shell。已完成第一次 daily 與 hourly 備份；daily 已從 NAS 取回、解密並驗證兩個 dump checksum。遷移另已實際還原兩庫與停寫 S3 快照，核對全部 table count。
- NAS 目錄：`/volume1/hsulab-backups/hsulab-production-DO-NOT-DELETE/{hourly,daily}`，root-only，保留至少 30 天。僅清理這個專用目錄已完成的舊加密備份，不 prune 原資料或其他備份。
- CP `/opt/hsulab` 保存 root-only config/secrets/state，備份公鑰在 CP。私鑰只在 Mac `portal/secrets/k8s/backup-decrypt.key`；管理者需另保存一份離線私鑰，否則 Mac 遺失時加密備份不可恢復。

這是定期可恢復副本，**不是 NAS hot standby、即時複寫或 PostgreSQL PITR**。例行 daily S3 export 不中斷服務，不提供全站 DB／S3 的同一時間點交易快照；並發上傳／刪除可能影響配對，重大變更使用發佈前停寫備份。要嚴格一致／更小檔案 RPO，需要另實作 versioned object retention 或完整停寫快照。備份失敗看 systemd Result、journal 與 `/opt/hsulab/state/last-*-backup`，不把排程已存在當成功。

```sh
# CP：看備份狀態，不顯示秘密
sudo -n systemctl list-timers 'hsulab-backup*'
sudo -n systemctl show hsulab-backup@hourly.service -p Result -p ExecMainStatus
sudo -n journalctl -u hsulab-backup@daily.service --since today --no-pager
sudo -n /opt/hsulab/bin/backup.sh hourly
sudo -n /opt/hsulab/bin/backup.sh daily

# Mac：將選定 CMS 取回私有目錄後解密；不要覆寫正式環境
umask 077
openssl cms -decrypt -binary -inform DER -in BACKUP.cms \
  -inkey secrets/k8s/backup-decrypt.key -out restored.tar.gz
mkdir -m 700 restore-review
tar -xzf restored.tar.gz -C restore-review
(cd restore-review && shasum -a 256 -c SHA256SUMS)
```

先在隔離空庫用 PostgreSQL 17 pg_restore 檢查與恢復，核對 schema、資料與角色；S3 用 `export-s3.mjs --restore`，指定隔離三個私有 bucket 後執行，保存原 ContentType 等 metadata。先改腳本的固定 endpoint/bucket，不要將恢復程式指向正在服務的正式 S3。恢复 runtime keys、正確 issuer/client 與 ACL，驗證後再切入口。歷史備份中的已刪信件需核對 audit，避免復活。

## 實際發佈證據

2026-10-04 K8s 實際發佈完成：網站 v0.1.4 [37200768288](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37200768288)，Portal v0.1.3 [37200999562](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37200999562)。兩個 hosted deploy job 都取得 NAS 備份回覆、Prisma Job Complete、app／expiry readiness 與公開 health，未重建失敗部署的網站映像。Portal mail job 亦成功發布寄信與收件 Worker；真人投遞與帳號綁定仍未驗收。NAS 的兩把 Actions key 已改只接受 K8s 主機 10.70.50.1/32，原 fixed-command／restrict 保留。

網站 startupProbe 先成功讀取 /zh，才啟用 readiness；避免新容器第一次 SSR 初始化由訪客承受。兩個公開入口、OIDC 及 Worker health 已回 200，匿名私人信箱回 401。新站不再依賴 NAS Docker daemon，NAS 僅位於備份／部署 bridge 路徑。

## 現在仍需完成

目前所有主資料和兩個 connector 在單一 CP VM；worker-1 未啟動，沒有主機 HA，NAS 備份也仍在同一實驗室。PVE thin pool 尚有空間但 virtual allocation 超過實體，應持續監看實體 data/metadata 使用率、資料盤空間、備份年齡與外部 health；告警通知及完整異地復原演練尚未建立。不要把兩個 connector 副本當兩台獨立主機。

GitHub／Discord 真實 OAuth secret、本人登入／綁定、兩位管理員 Email 驗證、真實收信附件、SPF/DKIM/DMARC 原始信頭、第一批信箱 owner/ACL 仍需完成。MFA 重設後受限重新註冊、durable mail outbox／網站通知寄信 worker、至少兩個真實 SAML SP 與 SLO 仍未完成，詳見 RELEASE-READINESS.md；不能因本次搬遷宣稱完整產品安全验收完成。
