# Portal 收件匣：Email Worker API 設計

2026-10-03。使用者已指定：**收件匣在 Portal 裡；Email Worker 直接提供 API，取消 NAS 信件匯入／同步。**另已核定：刪除先進垃圾桶、保留 30 天後自動永久刪除，可還原或手動永久刪除；本人管理個人信箱、共用信箱僅管理者可刪除，影響該信箱所有成員。本文件取代原匯入方案。信件正式儲存位置、讀取授權、aliases 與備份仍待確認；目前是設計與合成資料 UI，尚未切換真實 catch-all。**Worker API 不代表必須把資料移出 NAS。**

## 尚待選擇：即時 API 的正式儲存

| 候選 | 唯一正式資料 | 請求方式 | NAS 離線 | 持久化／費用影響 |
| --- | --- | --- | --- | --- |
| NAS 即時 API（建議，沿用原持久化方向） | NAS Portal 專用 PostgreSQL 與獨立私有郵件 bucket | Worker 在收信時直接呼叫 NAS storage API，讀取／操作也即時呼叫，不做輪詢匯入 | 新信箱無法保存／讀取；故障時的 SMTP 處理與 Gmail 保留方式需在切換前確認 | 沿用 NAS 備份與容量管理，不新增 D1／R2 郵件儲存 |
| D1＋私有 R2 | Cloudflare D1 索引與私人 R2 信件物件 | Worker 寫入 bindings，Portal 按需呼叫 Worker API | Worker 可繼續收信；Portal 登入／讀取仍依賴 NAS 後端 | 信件改存雲端；額度、超額費用與独立備份須核定 |

兩種都没有 NAS mail importer、同步 cursor 或定期拉取；差別是服務在請求時直接存取哪份正式資料。推薦 NAS 是為了保留原有「資料庫與 S3 放 NAS」的決定；若優先要求 NAS 離線仍收信，可選雲端候選。這是架構推論，尚未實作或量測延遲。

NAS 候選的最小資料流：

```mermaid
flowchart LR
  Email[Cloudflare Routing] --> Worker[Email Worker：收信／API]
  Portal[Portal：登入與同源 BFF] --> Worker
  Worker -->|簽章 HTTPS，經既有 Tunnel| Store[NAS 郵件 storage API：權限／資料操作]
  Store --> DB[Portal 專用 PostgreSQL]
  Store --> S3[NAS 私有郵件 bucket]
```

- Tunnel 由 NAS 出站建立連線，不需要成大 IP 能被外部直連；此候選仍需新增並核准精確 API 路由、驗證來源與服務秘密，不開放 S3 或資料庫。[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
- 沿用 Portal session、短效 actor 簽章、每次信箱／信件／附件授權、來源與重放檢查；NAS storage API 不相信任意 user ID 或「來自 Cloudflare」就授權。秘密不送到瀏覽器。
- 原始 MIME 必須串流／有大小與時間上限；未成功持久化不可回報已保存。NAS 離線時的拒收／轉寄策略需確認，不能承諾 Cloudflare 一定重送，也不能先接受後丟信。
- 私有郵件物件與應用圖示使用不同 bucket／存取範圍。metadata、原始信件、垃圾桶與刪除工作一起備份；清理只由單一正式 storage 負責，不讓 Worker 與 NAS 各自刪一份。

以下 D1／R2 資料表與 storage 細節屬於**雲端候選**，選定前不建立資源；既有 UI、垃圾桶規則與共用安全原則不受此選擇影響。

## 雲端候選：資料流與責任

```mermaid
flowchart LR
  Sender[外部寄件者] --> Routing[Cloudflare catch-all]
  Routing --> Inbound[hsulab-inbound-mail email handler]
  Inbound --> R2[私人 R2：原始信件／正文／附件]
  Inbound --> D1[D1：信箱／索引／權限／個人狀態]
  UI[Portal /mailbox] -->|既有 session cookie| Portal[Portal API：驗證登入]
  Portal -->|出站 HTTPS + 短效請求簽章| MailAPI[同一 Worker 的 fetch API]
  MailAPI -->|每次檢查信箱權限| D1
  MailAPI -->|授權後串流| R2
```

這是同一封信的一份正式資料：收信寫入 Worker 所屬儲存，列表、搜尋與閱讀直接查這份資料；沒有每分鐘拉取、NAS mail importer、同步 cursor 或 ack 後刪除流程。D1 metadata 與 R2 MIME 是同一服務的索引及物件，不是兩套信箱複本。

Portal 後端是現有登入的 BFF：瀏覽器呼叫同源 `/api/v1/mail/*`，後端驗證 session、代理一次 Worker API。這多一個出站 HTTPS 請求，但不增加輪詢匯入等待，也不需要讓成大 IP 接受外部 SMTP／API 連線。效能仍以實際延遲為準，不先宣稱零延遲。

- Worker 是信箱資料及 ACL 的唯一來源；不在 NAS PostgreSQL 複製信件或 mailbox ACL。
- Portal 維持中央 User／session／停權；Worker 只引用不可變 User ID，不複製帳號、email 登入憑證或整張 User 表。
- 其他網站／Portal 資料庫、S3 與部署沿用已核定 NAS 配置。**信件改存雲端是與原持久化要求不同的決策，需確認後建立資源。**
- NAS 或登入後端故障時，Worker 仍可獨立接收信件；Portal 登入與信箱讀取暫不可用。不能把獨立收信說成 Portal 完全離線可用。
- `hsulab-mail` 繼續負責既有系統寄信，`hsulab-inbound-mail` 負責收信與信箱 API，避免收件故障影響登入碼。

## 已查證的平台條件

現有 `hsulab.net` Email Routing 啟用、ready，subaddressing 已啟用；有效 catch-all 目前轉寄既有 Gmail。2026-10-03 唯讀 HSU Lab API 盤點：R2 有既有 `volleyai` bucket，D1 列表為空；未讀取 bucket 內容、未建立郵件資源、未改 routing。既有 bucket 不與新郵件共用，已存在 R2 不代表有剩餘免費額度。

Email handler 可取得 envelope `from`／`to`、`rawSize` 與原始 MIME stream；信箱 UI 要閱讀信件，必須保存這些資料，Routing 本身不是信箱儲存。[Email handler](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/)

| 產品          | 免費額度／限制                                                             | 對本方案的影響                                               |
| ------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Workers Free  | HTTP CPU 10 ms、128 MB 記憶體、每日 100,000 requests                       | 不能承諾大型 MIME 解析都成功；避免高頻背景刷新與全量讀取     |
| D1 Free       | 每日讀取 500 萬 rows、寫入 10 萬 rows；單一 database 500 MB，帳號合計 5 GB | 索引、限制搜尋範圍與分頁；超額時查詢失敗，不假裝空信箱       |
| R2 Standard   | 每月 10 GB-month、100 萬 Class A、1,000 萬 Class B；對外傳輸免費           | 原始信與附件保存會累積；超額可能計費，免費額度不是費用硬上限 |
| Email Routing | 信件上限 25 MiB；Worker CPU／記憶體限制仍適用                              | 原始 MIME 串流保存，解析設上限；收件上限不等於完整解析能力   |

來源：[Workers limits](https://developers.cloudflare.com/workers/platform/limits/)、[D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)、[D1 limits](https://developers.cloudflare.com/d1/platform/limits/)、[R2 pricing](https://developers.cloudflare.com/r2/pricing/)、[Email limits](https://developers.cloudflare.com/email-service/platform/limits/)。這些是平台額度，不是實驗室剩餘用量；既有 Worker 與其他資源會共用部分帳號額度。

不購買 Workers Paid、不自動升級。雲端候選需核對整個帳號的 R2 剩餘用量與付款狀態；已有 bucket 不是新郵件的費用授權。容量／用量警示要在切換前具體設好；僅有帳單通知不能保證零支出。無費用授權時，不把無限 catch-all 與永久保存承諾成免費服務。

Free 對外寄信仍限帳號已驗證的收件地址；收信 API 不會解除這個限制。第一版不提供可用的撰寫／任意回覆功能，`email()` 事件中的即時 reply 也不是日後從 UI 任意回信。[Email pricing](https://developers.cloudflare.com/email-service/platform/pricing/)

## 安全邊界

### Portal 登入到 Worker

1. 每次 Portal mail API 請求沿用現有 session 驗證：登入有效、帳號 ACTIVE；寫入沿用同源／CSRF 檢查。不從 body 或瀏覽器 header 接受 actor ID、角色或服務 token。
2. Portal 用獨立私鑰與已安裝的 `jose` 簽署短效 request assertion，建議有效 60 秒、最多 5 秒時鐘容差；包含固定 issuer／audience、actor UUID、精確 operation、HTTP method、path＋query 與 body SHA-256。Worker 固定允許演算法與可信公鑰，拒絕過期、錯用途、錯請求或超長效期。
3. Worker 驗簽後仍查當前 `MailboxAccess`；簽章證明請求來自 Portal，不代表 actor 有任意信箱權限。Worker 不接受 wildcard scope，也不因 Portal `admin` 就自動授予所有人的信件閱讀權。
4. 列表、搜尋、未讀計數、正文、附件、原始 `.eml` 與狀態更新，都在 DB 查詢內加入 actor 的 mailbox ACL。禁止只驗列表、detail／download 卻按 ID 直接讀 R2。不可存取與不存在統一 404；隔離匣另授權。
5. Portal 每次重新驗證 session；Worker 每次查 ACL，初版不加 ACL 快取或讀 replica。已簽請求在短 TTL 內仍有有限窗口，不能宣稱停權能取消已開始的下載。
6. Worker API 不設定給瀏覽器的寬鬆 CORS；所有資料回應 `Cache-Control: private, no-store`。私鑰只在 NAS 私密 env、公鑰只供 Worker 驗證；簽章和服務秘密不進瀏覽器、URL、repo 或 UI agent。
7. 個人狀態寫入用 absolute state（如 `{read:true}`），限制允許欄位，不用 toggle；已讀／星號／封存不影響其他成員。刪除／還原／永久刪除綁定 message、目前 version 與狀態，CAS 防止舊請求重放清掉剛還原的信；永久刪除需明確確認。新增 mailbox 授權另有管理權限及防重放，未實作前不開放。

只驗固定 service token、只信任 IP、或只靠 UI 隱藏信箱，均不足以提供多使用者信箱。CF 管理 API token 只供部署；執行期直接使用 D1／R2 bindings，不把帳號管理 token 放進 Worker 資料路徑。

### 郵件與附件內容

- 用 envelope RCPT TO 決定歸屬，Header To／Cc／From 都是外部輸入。aliases 必須明確登錄；plus address 僅按已核准規則映射，不能任意去掉 `+tag` 將信授予錯誤使用者。未知地址進隔離匣，不自動給同名 username 歷史信。
- 限制 raw bytes、MIME parts／巢狀層數、附件數／解碼後大小、主旨與地址長度；SQL 使用 prepared statements，搜尋 query 與 page size 設上限。區分 SMTP envelope sender、顯示 From 與驗證結果，不把 From 當已驗證身份。
- 預設純文字；HTML 需要可靠解析與白名單清理，再放入隔離容器。阻擋 scripts、事件屬性、forms、iframes、遠端圖片／追蹤與不安全網址；不把未清理 MIME HTML 直接 `dangerouslySetInnerHTML`。
- 附件／`.eml` 授權後串流下載：私人 bucket、無 public `r2.dev`／custom domain、不暴露任意 key；安全檔名、`Content-Disposition: attachment`、`nosniff`，不把 HTML／SVG 附件當 Portal 同源文件開啟。
- HTTP 限流按可信 actor／operation，收信另管 bytes／件數；平台 edge rate limit 不能冒充嚴格全域支出上限。大範圍 catch-all 的垃圾信會消耗容量，需要隔離匣與可觀察配額，不自動回信造成 backscatter。
- 記錄 request／delivery ID、狀態、錯誤代碼與大小；不記正文、附件內容、session cookie、JWT、私鑰。開啟 Workers logs／traces，明確採樣。

## 保存與失敗處理

Worker 的 `email()` 與 `fetch()` 可在同一部署，但接收事件不走瀏覽器身份，HTTP API 不提供匿名 raw-mail 上傳入口。

1. 每次 delivery 以 `crypto.randomUUID()` 建立 ID；以 R2 stream 寫原始 `.eml`，附有限長度的 envelope／接收時間 metadata。**先 await 原始物件保存，再建立最小 D1 信件與 mailbox 索引**，不靠返回後無保證的背景工作完成首次保存。
2. R2／D1 沒有跨產品交易。D1 成功索引後才列為可見；若原始物件已保存而索引失敗，保留物件與可修復 metadata、記錄 delivery ID。受限修復操作按失敗 ID 補建索引，不新增 NAS 同步服務，也不自動清理未索引信件。
3. 最小索引先保存 envelope、時間與原始 key；MIME 解析為後續同服務操作。用成熟 parser，但只有在實測 Free CPU／記憶體範圍內才啟用相應大小。不要在收件事件先解析全部附件，超時後連原始信也沒有。
4. 解析成功才公開相應正文／附件索引；解析失敗保留 `parse_failed` 或 `raw_only` 狀態，提供獲授權的 `.eml` 下載。修復只重建衍生資料，不刪原始信。不能承諾任意 25 MiB 信件都可在 Free 解析；超出能力時先告知限制，再決定計算出口，不暗自用 NAS importer 補回舊方案。
5. `message.raw` 是單次 stream；先存 R2，再從保存物件讀取，避免為多份解析／轉寄無上限 tee 緩衝。切換期 Gmail forwarding 的 stream 相容與失敗行為在限定 alias 驗證後才啟用。
6. 接收保存失敗不得記成成功。`setReject()` 是永久 SMTP 拒絕，不當成暫時重試；不推定 Cloudflare 保證無限重送。catch-all 切換前須確定儲存失敗的實際錯誤／告警與既有轉寄回復路徑。[Email handler](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/)
7. delivery ID 對同一保存／索引操作冪等；SMTP 再次投遞可能產生新 ID，保留可能重複信。不以可偽造 Message-ID 自動丟棄信件或作授權依據。

建議資源名稱：Worker `hsulab-inbound-mail`、D1 `hsulab-protal-mail`、私人 R2 bucket `hsulab-protal-mail-do-not-delete`，正式／測試環境使用不同 binding 與資源。名稱只助辨識，防誤刪還靠最小部署權限、原始資料不自動到期、備份與復原紀錄。

D1 匯出與 R2 原始物件備份需配對，包含 ACL／個人狀態及 key；若日後選 NAS 作備份目的，那是獨立備份，不參與讀信路徑。RPO／RTO、備份目的及還原程序在真實收信前確認，不把雲端耐久性當作完整備份。永久刪除在正式信箱生效，既有 Gmail 轉寄與歷史備份不會自動消失；這些副本的保存／清除政策須另定。復原舊備份時套用刪除紀錄，避免把已永久刪除信件重新公開。

## 已核定：垃圾桶與永久刪除

```text
收件匣／封存 → 移到垃圾桶 → 30 天內還原 → 原資料夾
                      ├→ 使用者確認永久刪除
                      └→ 到期排程永久刪除
```

- 個人信箱僅本人能操作；共用信箱僅 mailbox 管理者能刪除、還原與永久刪除。一般讀取成員不能由 API 繞過；共用信件入垃圾桶後影響該信箱所有成員。角色／mailbox ACL 變更後每次重新驗證。
- 刪除是 mailbox delivery 層級狀態，不是 `MailUserState.archived`。伺服器以 UTC 寫 `trashedAt` 與 `purgeAfter = trashedAt + 30×24 小時`；重試同次刪除不重設期限。還原保留先前封存／星號／個人已讀狀態，清除垃圾桶時間；還原後再次刪除才開始新期限。
- 進垃圾桶後從一般列表／搜尋／未讀計數排除；垃圾桶有自己的列表、還原、立即永久刪除及期限提示。期限到或已領取清理工作後，API 拒絕還原／再次下載，即使排程尚未刪完 R2。GET 永不執行刪除。
- 手動永久刪除需在垃圾桶內、顯示信件與所屬信箱並確認；服務端檢查 session、CSRF、manage ACL、message version 與垃圾桶狀態。以相同清理操作處理手動與到期清理，不提供「繞過垃圾桶永久刪除正常信件」的快捷入口。
- Worker 每小時 Cron Trigger 有界處理到期信件與前次中斷工作；建議每批 10 封，保留剩餘工作至下次。30 天是保留截止，實體清理在之後排程執行，通常下一小時內；平台故障／大量積壓會延遲，告警不可冒充已刪完。初版不新增 Queues／NAS 清理服務，實测確有吞吐需求再調整。
- 清理先在 D1 以 version／狀態條件領取為 `purge_pending`（附租期供中斷接手），阻止併發還原；R2 原始信／正文／附件逐項 await 刪除，缺失視為已完成。任一步失敗保留清理狀態、退避重試，不先刪 D1 的 object keys。
- R2 刪除完才交易清掉正文索引、附件與個人狀態；只留 delivery ID／purgedAt 的最小刪除紀錄供冪等、復原核對與防止修復程序復活信件，不保留主旨、地址或正文。清理兩次不會再次刪其他信件。
- 初版每個 envelope delivery 擁有獨立 R2 keys，不跨信箱去重。清理範圍限定該信箱 delivery；若物件實際有其他有效引用，保留共享物件，最後引用消失後才刪除。不得按寄件者、Message-ID、檔名或寬泛 prefix 批次刪 bucket。
- 記錄誰將哪個 delivery 入垃圾桶／還原／永久刪除、執行來源 manual／scheduled 與結果；不記信件內容或秘密。到期規則不得套到未索引的收件失敗物件、正常信件或其他信箱資料。

自動清理需要新 Worker 的 Cron handler 與真實儲存；目前 UI 只模擬刪除／還原／確認永久刪除，**沒有在既有 NAS／Cloudflare／Gmail 執行刪除，也沒有把 UI 計時器當成正式清理。**

## 最小資料與 API 草案

以下屬待評審契約，不是已建立的 schema／migration。D1 使用自己的 SQL schema，不把 Portal Prisma 模型跨庫引用。

| 資料                      | 用途                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Mailbox／MailboxAlias     | 管理的信箱、確切 aliases、啟用狀態；未知地址的隔離匣                                                                            |
| MailboxAccess             | actor User ID、mailbox ID 與 read／manage 權限；不保存中央 User 複本                                                            |
| MailMessage／MailDelivery | 接收 ID、envelope、原始 R2 key、時間、有限 metadata／解析狀態；delivery 保存 trashedAt／purgeAfter／version／purge_pending 租期 |
| MailAttachment            | 解析成功的 message 關聯、私人 key、安全檔名、bytes／媒體類型                                                                    |
| MailUserState             | `(actorId,messageId)` 唯一；個人 read／starred／archived 與併發版本                                                             |

| Portal API                                                | Worker operation   | 規則                                                                                                 |
| --------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------- |
| `GET /api/v1/mail/mailboxes`                              | listMailboxes      | 只回當前可存取信箱及其計數                                                                           |
| `GET /api/v1/mail/messages`                               | listMessages       | mailbox／folder／query／cursor；建議每頁 20、最多 50，回穩定 `(receivedAt,id)` cursor                |
| `GET /api/v1/mail/messages/:id`                           | getMessage         | metadata／正文／解析狀態，不自動改已讀                                                               |
| `PATCH /api/v1/mail/messages/:id/state`                   | updateState        | 有效 session＋CSRF，absolute state、版本衝突回 409                                                   |
| `POST /api/v1/mail/messages/:id/trash`                    | trashMessage       | 本人／共用管理者；依目前 version 將 delivery 入垃圾桶，已在垃圾桶不延長期限                          |
| `POST /api/v1/mail/messages/:id/restore`                  | restoreMessage     | 同一 manage ACL；30 天期限內且未開始清理，恢復原資料夾                                               |
| `DELETE /api/v1/mail/messages/:id`                        | purgeMessage       | 只接受垃圾桶信件與正確 version；確認後領取同一永久清理操作，可回 202 pending，不能假裝原始物件已刪完 |
| `GET /api/v1/mail/messages/:id/attachments/:attachmentId` | downloadAttachment | 檢查 actor、message 與 attachment 關聯後串流                                                         |
| `GET /api/v1/mail/messages/:id/raw`                       | downloadRaw        | 相同 ACL，私人原始 `.eml` 下載                                                                       |

契約沿用已安裝 Hono／Zod OpenAPI 與型別生成流程，正式串接取代 UI 的 Preview 型別；不維護兩份手寫 API DTO。列表只回 metadata／摘要，開信才讀正文，下載才讀附件；搜尋初版只做寄件者／收件地址／主旨，在可存取範圍查詢。D1 的 LIKE／GLOB pattern 限 50 bytes，若使用 LIKE，必須連同跳脫字元與 wildcards 驗證 UTF-8 bytes；UI 預覽的 100 字限制不代表正式 API 可照搬。不加全文搜尋服務、完整 threading、WebSocket 或高頻輪詢。重新進頁／篩選／使用者刷新時按需查詢，保留明確 loading／error／重試。[D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

## Design patterns 與 SOLID 落地

| 原則／模式            | 具體做法                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| BFF                   | Portal 使用現有登入與同源 cookie，Worker 負責郵件；瀏覽器不持有後端服務秘密                                      |
| Single Responsibility | 接收保存、身份／ACL、信件操作、D1／R2 存取各有具名函式／模組；handler 只組裝                                     |
| Open／Closed          | MIME parser 與資料存取有明確呼叫契約；換 parser 不改登入及頁面，新增 folder 不重寫驗簽                           |
| Liskov Substitution   | 替換 parser／存取實作時保留 raw-only／失敗、授權與串流語意；不靠型別斷言把失敗當成功                             |
| Interface Segregation | UI 只依 list／detail／state／download 契約，不取得 bucket 管理、mail ingest 或部署能力                           |
| Dependency Inversion  | 操作函式明確接收 D1／R2 binding 及已驗證 actor；可在最小 runtime check 替換依賴，不在 handler 硬寫管理 API token |

從 `worker.ts` 的 `email`／`fetch` 入口、郵件操作、授權及 storage 邊界開始；職責真的增長才分檔。沿用平台 bindings、現有 `jose`／驗證工具，不先加入 DI container、每個表一個 repository class、單一實作 factory 或空介面。SOLID 用來保護責任與安全邊界，不以檔案數當作達標證據。

## Portal UI 與 Claude 交接

UI 由使用者授權的 Mac Claude Code 製作，主代理已接入 Portal `/mailbox` 導覽與既有 AppShell；正常入口仍需真實登入。另有本機 `http://localhost:5174/mailbox-preview.html`，以合成 member 呈現相同 Shell，供不登入的視覺評審；它不建立 session 或 local-admin。

桌面含信箱／資料夾、列表、閱讀區；小於 1280px 使用列表→閱讀→返回，保留手機與鍵盤焦點。可篩選可存取信箱、搜尋、未讀、星號、封存與垃圾桶；可模擬刪除／還原／確認永久刪除及唯讀共用信箱沒有刪除按鈕。全部為 `.example` 合成資料，操作只在頁面 state，不執行 30 天自動清理。未接真實收信、ACL、API、正文清理或附件下載；可見的權限篩選不是安全驗收。服務狀態改為 API 載入／連線失敗／最後更新，不再顯示 NAS 匯入延遲。

Claude 的檔案範圍僅 `apps/dashboard/src/features/mailbox/**` 與 `mailbox-preview.html`；不讀 `.env*`、秘密、真實信件，不用 Cloudflare／Wrangler／SSH／GitHub／Docker，不改 API／schema／deploy／lockfile，不 commit／push。主代理負責路由、真實 API、Cloudflare skill、憑證與部署。交付細節與實際檢查見 `apps/dashboard/src/features/mailbox/HANDOFF.md`。

## 實作與切換順序

1. 選定 NAS 即時 API 或 D1＋私人 R2 正式儲存，並確認讀取 ACL／初始 aliases／隔離匣、備份與 Gmail 保留意願；垃圾桶 30 天與共用信箱管理者刪除已核定，不重問。UI 評審可以獨立進行。兩種均沒有「先存雲端再同步 NAS」。
2. 主代理依選擇實作最小 inbound Worker、正式 storage、Portal BFF、生成契約、短效簽章與 ACL；NAS 候選使用 NAS metadata／S3 與受驗證 storage API，雲端候選使用 D1／R2 bindings。秘密只走既有私密管道。Wrangler 依 repo 版本與 generated Env 配置，正式／本機資源分離。
3. 正式 catch-all 保持 Gmail，先用限定測試 alias：一封合成信走接收→持久化→登入後列表／閱讀／私人附件；最小 runtime check 涵蓋跨信箱／唯讀刪除拒絕、惡意 HTML、保存／解析失敗、垃圾桶還原／期限邊界、永久刪除與中斷重試不影響其他引用。使用假時鐘查 30 天，不真的等一個月；只查新增路徑。Free MIME 能力用一個明確大小案例實測，不重跑身份全套或長時間壓測。
4. 保存舊 routing 動作，確認新 Worker 的收信保存／錯誤處理與备份後才切換 catch-all。讀回精確規則與確認合成信；回滾恢復舊 forward，保留已收到的資料。
5. Portal 沿既有 Bun frozen install／Actions cache／image／release.sh／NAS runner 更新 BFF；Worker 使用独立受限 deployment token，metadata migration 在選定的正式儲存執行。備份後變更 schema，API 保持相容；不把 deploy、Docker cleanup、Worker 刪除與資料 bucket／DB 刪除綁在一起。尚無可用 CI 憑證時維持 gate 關閉，不宣稱自動發佈已完成。

網站／Portal 全案的正式發佈仍依 `RELEASE-READINESS.md`。本設計及假資料 UI 完成，不代表真實 email、NAS 應用或公開入口已上線。
