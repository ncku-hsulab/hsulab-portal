# Portal 收件匣：正式資料流與操作

2026-10-04 儲存後端由 NAS 移至 PVE K8s、NAS 留加密副本；沿用 2026-10-03 已核定的即時資料流：收件匣在 Portal，Email Worker 提供即時 API，K8s 儲存後端 保存 PostgreSQL 與私有 S3，保留既有 Gmail 副本。不使用同步、D1、R2、匯入器或輪詢。

Cloudflare catch-all → hsulab-inbound-mail → K8s 儲存後端 storage API → Portal PostgreSQL／私有郵件 bucket。
Portal /mailbox → 同源登入 BFF → Worker API → 同一 K8s 儲存後端 storage API。

## 認證與存取

- BFF 驗證既有 session，以 ES256 簽署 60 秒請求：actor UUID、session UUID、HTTP method、完整 path/query、body SHA-256、issuer／audience。簽章私鑰只在 K8s 儲存後端；瀏覽器不取得服務 token、簽章金鑰或 S3 key。
- Worker 驗證後，以独立 storage token 呼叫 K8s 儲存後端。K8s 儲存後端 再驗證 actor 簽章、目前有效 session、帳號與逐物件 ACL；不能把任意 user ID、Cloudflare IP、同 email 或全域 admin 身份當作私有信箱授權。
- 個人地址明確綁定 owner UUID，只有本人讀取／管理。共用 read/manage 逐人配置，只有管理者可刪除、還原及永久刪除。未知 envelope RCPT 進隔離匣；隔離匣只給指定管理員，且不包含在「全部信箱」。第一批個人／共用地址與擁有者仍待提供。
- 修改經 Portal 同源／CSRF 檢查，採 absolute state＋版本 CAS，衝突回 409；GET 不標記已讀或刪除。Worker 每 actor 每分鐘 120 請求平台限流；JSON 16 KiB、搜尋 100 字、每頁 50＋穩定 cursor。

## 保存與 MIME

- 原始 MIME 上限 25 MiB，先建立 object manifest、再寫入私有 S3，成功後才發布列表。postgres advisory transaction lock 序列化總容量預留；MAILBOX_STORAGE_LIMIT_BYTES 預設 10 GiB，原始信與附件按保守 2 倍 MIME 預留。超限保留 Gmail 副本，不宣稱已存 K8s 儲存後端。
- postal-mime **4.0.2**（MIT-0，使用者核定），MIME 深度 20、headers 64 KiB、最多 100 附件及有界正文。HTML 僅投影為文字，沒有 remote image、HTML 注入或腳本；原格式可下載原始 MIME。
- 解析或附件寫入失敗時保留完整原始信，標示 raw_only；未完成的附件不供下載，保留 manifest 供限定該 delivery 的清理。
- 郵件 bucket 為 hsulab-protal-mail-do-not-delete，與應用圖示分開、沒有公開權限／host port。附件每次重新授權，經 BFF 串流，以 attachment／octet-stream／nosniff／sandbox／no-store 回應；不回傳 S3 key 或公開 URL。
- Worker 先嘗試原有 Gmail 轉寄，失敗仍嘗試 K8s 儲存後端；K8s 儲存後端 失敗但 Gmail 成功會記錄未存 K8s 儲存後端。兩邊都失敗時 handler 回報失敗；不假設 Cloudflare 必定重送，不把原始信丟入背景 waitUntil 後提前回報成功。

## 垃圾桶

- UTC trashedAt＋30×24 小時作為保留截止；重複同次刪除不延長。還原保留個人 read/starred/archived 狀態。共用刪除影響所有存取成員。
- 垃圾桶、搜尋、未讀與一般列表分開；到期或取得 purge lease 後立即拒絕還原與下載。永久刪除只允許垃圾桶內信件，UI 顯示確認與所屬信箱。
- 手動永久刪除與 Worker 每小時 Cron（17 分）使用同一 storage 操作。有界每批 10 封，5 分鐘 lease，逐一 await exact object keys 刪除後才清除正文、附件 metadata、個人狀態及地址。失敗回 202 pending，保留 manifest，下次接手；不按 prefix／Message-ID／寄件者批次刪除。
- 僅保留最小 delivery ID、mailbox ID、刪除時間與 audit，避免重試復活已清理郵件。到期是存取截止，實體清理可能受排程／故障／積壓延遲，不冒充已刪完。
- 永久刪除只清除正式信箱；Gmail 副本及已有備份不會自動消失。發佈前停寫備份保存 DB／S3 與私有配置，加密存回 NAS；每小時 DB、每日完整副本仍不是異地災難備援。還原歷史备份前須核對刪除 audit，避免復活信件。

## 主機操作

在部署好的 Portal API 容器中，沿用它的 runtime env：

```sh
bun run mailbox:configure quarantine 隔離匣 - nm6154041:manage yiyuhsu:manage
# 已確認真實地址／擁有者後：
bun run mailbox:configure personal 顯示名稱 ADDRESS@hsulab.net OWNER_USERNAME
bun run mailbox:configure shared 顯示名稱 ADDRESS@hsulab.net USERNAME:manage ANOTHER_USERNAME:read
```

指令需要主機／資料庫權限，核對帳號存在且未停用，原子更新明確 ACL 並留稽核；不會把既有個人信箱重新分配給其他人。管理員建立信箱 API 為 POST /api/v1/mail/mailboxes，亦重新驗證中央角色與 member IDs。

## 檢查邊界

CI 的 mailbox-flow.integration.ts 使用獨立容器資料庫、私人測試 bucket 與合成帳號，檢查跨信箱拒絕、MIME、安全下載、CAS、CSRF、垃圾桶及清理中斷重試。這不是正式收件證據；部署後仍需核對 Worker／Cron／routing 設定，並觀察一封真實投遞及本人登入。正常 Portal 不載入 sample-data；只有本機 mailbox-preview.html 保留設計合成資料。
