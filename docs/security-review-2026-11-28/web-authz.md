# hsulab-web 授權／身分／通知 安全稽核（唯讀）

- Repo：`/home/user/hsulab-web` @ `f53156cb99117aeedbd352085a7347c94efe5b9d`
- 對照：`/home/user/hsulab-portal`（僅讀 `apps/api/src/idp/oidc.ts`、`apps/api/src/features/account/email-change.ts`）
- 方法：逐檔追蹤程式碼；未執行、未修改、未對正式環境發送任何流量。`node_modules` 不存在，TanStack Start 1.168.60 的 `createCsrfMiddleware` 內部行為無法直接讀原始碼，只能以 repo 內 `test/ssr.smoke.mjs` 的驗收推論（已標註）。
- 分類：**程式碼已確認**／**正式設定待查**／**已排除**。

---

## 摘要表

| # | 標題 | 嚴重度 | 分類 |
|---|---|---|---|
| A3 | ICS 訂閱在停權、撤角色、解除綁定後持續有效，且本人無法自行撤銷 | 中（偏高） | 程式碼已確認 |
| A4-1 | 通知 email 在 Portal 換信箱／停權後停留在舊地址，寄送前無新鮮度檢查 | 中 | 程式碼已確認 |
| A4-2 | 停權／降權的管理員仍收管理員通知最長約 30 天 | 低 | 程式碼已確認 |
| A4-3 | Web Push 訂閱在登出、停權、解除綁定後不移除；共用裝置會收到前一人的通知 | 中 | 程式碼已確認 |
| A4-4 | 推播一次性 action token 不檢查中央身分狀態，停權者／同裝置他人可接受／婉拒邀請 | 中低 | 程式碼已確認 |
| A4-5 | 已排隊通知與提醒不檢查收件人狀態；停權者仍可被他人邀約 | 低～中 | 程式碼已確認 |
| B1 | 解除綁定不切割 Member 私有資料；改綁給另一人時，前一人的推播裝置／ICS 網址可讀新綁定者資料 | 中 | 程式碼已確認 |
| B2 | 成員可用同 slug 建立「翻譯」，冒充／改名他人文章（含已發布） | 中 | 程式碼已確認 |
| B3 | `/login?returnTo=` 開放重導（已登入時點擊按鈕） | 低 | 程式碼已確認 |
| B4 | 推播 action 端點 rate limit 以可偽造的 `X-Forwarded-For` 計鍵；全站上限可被耗盡 | 低 | 程式碼已確認（邊界設定待查） |
| B5 | 公開搜尋等端點無伺服器端配額（需求要求 429） | 低 | 程式碼已確認／邊界待查 |
| B6 | 成員可讀全部成員姓名（含未公開）與草稿成果標題 | 資訊 | 程式碼已確認 |
| B7 | 內部自訂頁的路徑與標題會送進 Umami | 資訊 | 程式碼已確認 |
| B8 | 精選成果開關需求寫「網站管理員」，程式為「編輯以上」 | 資訊 | 程式碼已確認 |
| B9 | CSP script 規則僅 report-only；ICS token 位於 URL path，邊界日誌是否記錄 | — | 正式設定待查 |
| X | 已排除項目（CSRF、OIDC、session、IDOR、草稿外洩、GET 變更狀態等） | — | 已排除 |

---

## Part A — 先前發現的獨立驗證

### 背景：中央撤銷實際如何到達 Web

- Web 沒有任何中央事件／webhook／back-channel logout 的接收端（`grep webhook|backchannel|suspend` 無結果）。撤銷完全依賴「下一次有 session 的請求」去打 Portal UserInfo／refresh。
- `src/features/auth/server/identity.server.ts:329-351`：同一 access token 的 UserInfo 結果快取 30 秒（`VERIFIED_CACHE_MS`，:59）；過期後重打 UserInfo。401 → `session.clear()` 並回 `null`（:338-342），**此分支在 `syncNotificationEmail`（:355）與 `syncNotifyLevel`（:371）之前 return**。
- Portal `apps/api/src/idp/oidc.ts:222-277`（`findAccount`）：帳號非 `ACTIVE`、需 MFA 復原、app 停用、或沒有 app 承認的角色、或中央 session 已撤（`centralSessionActive`）時回 `undefined`。oidc-provider 對 UserInfo 的 `findAccount → undefined` 回 401 `invalid_token`（附 `WWW-Authenticate`），openid-client 拋 `WWWAuthenticateChallengeError`，即 Web 的 :305 判定。refresh grant 同樣回 `invalid_grant`（:308-310 → :196-198 清 session）。
- 結論：**對「正在使用的瀏覽器 session」**，停權／撤除全部網站角色後最長約 30 秒（加 Portal 端處理）失效；access token 本身 300 秒（Portal `ttl.AccessToken: 300`），Web 也把驗證窗限在 5 分鐘（:53、:203、:291）。Portal 失聯時：快取過期後回 `unavailable`（:332、:343-350），不延長——**符合**需求「失聯不得超期延長」。
- 但：**停權與撤角色都走 401 分支**，所以 Web 永遠不會在這兩種情況下把本地 `notificationEmail`／`notifyLevel` 清掉。只有「UserInfo 成功但 `email_verified=false` 或角色為空」時才會清（:355-384）；以 Portal 現行 `findAccount` 實作，角色為空時根本不會回成功的 UserInfo，所以 :380 的路徑實務上幾乎走不到。

### A3. ICS 訂閱在停權／撤角色／解除綁定後持續有效

- **嚴重度**：中（偏高——feed 含會議連結 URL 與備註）
- **可信度**：高
- **分類**：程式碼已確認
- **位置**
  - `src/features/booking/server/calendar-feed.server.ts:77-84`：只以 `tokenHash` 查 `CalendarFeed`，沒有到期、沒有 Member 綁定狀態、沒有中央身分檢查。
  - 同檔 :87-125：輸出 `memberId` 的全部 CONFIRMED 事件（過去 90 天＋全部未來、含重複規則）、30 天內取消的會議；欄位含 `title`、`location`、`url`、`notes`（booking 的 `notes`/`url` 由**主辦人**填寫，包含視訊會議連結）。
  - `src/routes/calendar-feed/$token.ts:14`：`cache-control: private, max-age=300`。
  - `prisma/schema.prisma` `model CalendarFeed`：無 `expiresAt`；`onDelete: Cascade` 只在 Member 被刪除時觸發。
  - `src/server/retention.server.ts`：不清 feed。
  - 自行撤銷：`src/features/booking/server/notification.functions.ts:36-46` `rotateCalendarFeedFn`／`revokeCalendarFeedFn` 都要 `requireMember()`（有效 session）。管理員沒有任何撤銷他人 feed 的 server function（`revokeCalendarFeed` 只被這裡引用）。
- **逐情境分析**

| 情境 | feed 是否失效 | 多久 | 本人可自行撤銷？ |
|---|---|---|---|
| Portal 停權 | **否** | 永久（直到 Member 被刪或合併被取代） | 否：停權後無法登入 Web，`revoke` 需要 session |
| 撤除網站角色（Portal） | **否** | 同上 | 否（同上） |
| Web 管理員解除 Member 綁定（`linkMemberAccount` subject=null） | **否**：feed 綁 `memberId` 不綁身分（`member-account-merge.server.ts:270-281` 只改 central 欄位／email／level） | 同上；且若此人仍有網站角色，再登入會自動建立**新** Member（`identity.server.ts:406-452`），舊 Member 的 feed 設定頁再也進不去 | 否：舊 Member 已不屬於他 |
| 本人手動「重新產生」 | **是**：`rotateCalendarFeed` upsert 新 `tokenHash`（:55-65） | 伺服器端立即；客戶端可能仍顯示快取 ≤5 分鐘（`max-age=300`），外部行事曆已匯入的事件不會自動消失 | — |
| 本人「停止」 | **是**：`deleteMany`（:67-70） | 同上 | — |
| 管理員刪除 Member | 是（cascade） | 立即 | — |
| 帳號接手合併 | holder 的 feed 移到 target 或在 target 已有時刪除（`member-account-merge.server.ts:185-197`）；同一人，非洩漏 | — | — |

- **前提**：受影響者在停權前曾建立 feed（網址已在其手機／外部行事曆中，或曾被轉寄）。
- **可達路徑**：外部行事曆或任何持有 URL 的人週期性 `GET /calendar-feed/<token>.ics`，不需要 cookie。
- **影響**：被停權／離開實驗室的人（或 URL 洩漏後的任何人）可無限期持續取得此 Member 之後所有行程與會議的標題、地點、視訊連結、備註。違反 REQUIREMENTS.md「遵守中央撤銷與離線授權期限」與「收到停用…撤銷相關本站 session／快取並停止後續受保護操作」（:394）。注意該 Member 之後若被**改綁**給另一人，舊 feed 會改成輸出新綁定者的行程（見 B1）。
- **既有控制**：token 256-bit、只存 SHA-256 與 AES-GCM 封存副本、`noindex`、`no-referrer`、`private` 快取；本人可輪替／停止。
- **建議修法**
  1. `calendarFeedIcs` 讀 feed 時 join Member，要求 `centralIssuer/centralSubject` 非空，且最近一次成功中央驗證時間（新增 `identityObservedAt`，由 `currentIdentity` 成功路徑更新）在 N 天內（例如 30 天，與 Portal refresh 綁定期一致）；否則 404。
  2. `currentIdentity` 在 UserInfo 401／refresh `invalid_grant` 時（目前直接 clear session）額外記錄 `identityRevokedAt`，feed 與通知據此停止。
  3. `linkAccount` 解除綁定與改綁時刪除 `CalendarFeed`（以及 B1 的其他個人憑證）。
  4. 長期：訂閱 Portal 的版本化撤銷事件（需求 :393-394），收到停用／撤角色／解綁時刪 feed。
  5. 提供管理員「撤銷此成員的行事曆訂閱」操作。
- **Regression test**
  - 建 Member+feed → 模擬該 subject 的 UserInfo 401（或標記 `identityRevokedAt`）→ `calendarFeedIcs(token)` 應回 `null`。
  - 解除綁定後同 token 應 404；改綁給另一 subject 後同 token 仍 404。
  - `identityObservedAt` 超過門檻 → 404；重新登入後新 token 正常。

### A4. 通知在停權／換信箱／登出後的行為

#### A4-1. 通知 email 停留在舊地址，寄送前無新鮮度檢查

- **嚴重度**：中　**可信度**：高　**分類**：程式碼已確認（Cloudflare 收件白名單是否仍含舊地址：正式設定待查）
- **位置**
  - `identity.server.ts:336-342`：UserInfo 401 → clear 後 return，未同步 email。
  - `notification-email.server.ts:7-27`：唯一更新 `notificationEmail` 的路徑，只在 UserInfo 成功時呼叫（另：`completeLogin` 本身不同步，靠登入後第一個請求）。
  - Portal `email-change.ts:296-305`：換信箱成功後撤銷該使用者「其他」所有中央 session（管理員代改則全部）。Web 的 grant 若綁在被撤的 session，下一次 UserInfo 即 401 → 走上面的早退分支 → **本地仍是舊信箱**。
  - `delivery.server.ts:31-53, 124-125`：寄送只讀 `recipient.notificationEmail`，不看 `notificationEmailObservedAt`、不看綁定或中央狀態。
  - `channels.server.ts:44-58`：有地址就寄。
- **前提**：(a) 使用者在 Portal 換信箱且 Web 綁定的中央 session 被撤；或 (b) 帳號被停權／撤除網站角色。之後此人未再成功登入 Web。
- **可達路徑**：其他成員邀約此人（`bookableMemberWhere` 包含所有已綁定 Member，`booking.server.ts:20-22`）、此人自己的行程提醒（`reminders.server.ts:125-145` 不篩收件人狀態）、共同作者協作通知、管理員通知（A4-2）→ outbox → worker 寄到舊信箱。
- **影響**：持續把會議標題、時間、地點、發起人姓名與網站深層連結寄到舊信箱（`notification-content.ts` 不含 notes，已確認），**沒有時間上限**（直到此人再次成功登入）。舊信箱若是已回收的學校信箱或被他人控制，即為資訊外洩；也違反需求 :166/:397「通知信箱同步失敗需可觀察，不回退使用未經驗證的地址」——本實作在「中央已拒絕」時仍沿用最後一次快照。
- **既有控制**：只在 UserInfo `email_verified===true` 時寫入；timestamp guard 防止舊回應覆蓋新值；寄信 Worker 只寄給 Cloudflare 已驗證地址（舊地址若仍在白名單內則無效）。
- **建議修法**
  1. 在 401／`invalid_grant` 分支也記錄撤銷（`identityRevokedAt=now`、`notificationEmail=null` 或標記為 stale），即使 session 已失效也要先寫 DB 再 return。
  2. `attempt()` 寄 EMAIL 前檢查 `notificationEmailObservedAt` 在門檻內（建議 ≤ refresh 綁定期 30 天，或更短），且 Member 仍綁定、未標記撤銷；否則 `SKIPPED: stale_address` 並可觀察（計數／告警）。
  3. 中期：由 Portal 推送 email 變更／停權事件。
- **Regression test**：建 Member（email=old）→ 模擬 UserInfo 401 → 斷言 `notificationEmail` 被清或 stale 標記；有 PENDING EMAIL delivery 時 `deliverNotifications` 結果為 SKIPPED 且未呼叫 adapter；`ObservedAt` 超過門檻時同樣 SKIPPED。

#### A4-2. 停權／降權管理員仍收管理員通知（最長約 30 天）

- **嚴重度**：低　**可信度**：高　**分類**：程式碼已確認
- **位置**：`admin-recipients.server.ts:40-58`（`notifyLevelObservedAt >= now-30d` 即視為管理員）、:69-82（相同等級一天最多重寫一次）；`identity.server.ts:371-376` 只在 UserInfo 成功時同步。
- **行為**
  - 降權但仍有其他網站角色、且**繼續使用網站**：下一次 UserInfo（≤30 秒）同步為 editor/member → 立即停止。
  - 降權後不再造訪，或**停權／撤除全部網站角色**（UserInfo 401，不同步）：繼續被當成管理員收件，直到最後一次觀察時間＋30 天（因每日最多刷新一次，實際約 29–30 天）。
- **內容**：`membership.member_bound`（新綁定／自動建立的成員姓名與來源）、`system.delivery_failing`（哪個管道持續失敗）。透過站內（但已無法登入）、email（A4-1 舊地址）、push（A4-3）。
- **影響**：低敏感，但違反「停用、降權…停止後續受保護操作」。
- **建議修法**：同 A4-1 在 401 分支把 `notifyLevel` 設 null；或縮短 `notifyLevelMaxAgeMs` 至例如 1 天並配合每日刷新。
- **Regression test**：admin snapshot → 模擬 401 → `siteAdminIds()` 不含此人。

#### A4-3. Web Push 訂閱在登出／停權／解綁後仍存在

- **嚴重度**：中　**可信度**：高　**分類**：程式碼已確認
- **位置**
  - `identity.server.ts:484-505` `endSession`：只清 cookie、撤 refresh token，**不刪 `PushSubscription`**；`public/workspace-sw.js` 與 `push-client.ts:85-91` 只有使用者在設定頁按「移除」才 `unsubscribe`。
  - `prisma/schema.prisma` `PushSubscription.endpoint @unique`；`preferences.server.ts:156-160` upsert `where: { endpoint, memberId }`：同一瀏覽器換成 B 登入並開推播 → `P2002` → `FORBIDDEN`。即 **B 無法接手，A 的訂閱繼續留在這台裝置**。
  - `channels.server.ts:60-95`、`delivery.server.ts:110-125`：推送給該 Member 全部裝置，不檢查身分狀態。
  - 解綁（`member-account-merge.server.ts:270-281`）不刪推播裝置。
- **前提**：曾在某瀏覽器開啟推播。
- **可達路徑**：任何寄給該 Member 的通知 → push worker → 該裝置 service worker 顯示。
- **影響（持續送出的資料）**：標題（會議目的／文章標題）、時間、地點、發起人姓名、站內深層連結（含 booking id），收到邀約時還附 action token（A4-4）。持續時間：**無上限**，直到瀏覽器推播服務回 404/410（`channels.server.ts:78`）或使用者手動移除。共用／借用電腦、實驗室公用機、交還的手機皆適用。違反需求 :365「登出／切換帳號清除私人客戶端快取」。
- **既有控制**：endpoint 白名單（只允許瀏覽器推播服務，`web-push.server.ts:157-175`）、每人 10 台上限、SW 不快取頁面、深層連結只開同源。
- **建議修法**
  1. 登出流程：client 先 `unsubscribePush()` 並呼叫 `removePushSubscriptionFn`，再 POST `/auth/logout`；伺服器端 `endSession` 若能從表單取得 endpoint 也刪除。
  2. 同 endpoint 被另一 Member 註冊時，若該請求是有效 session 且瀏覽器能證明持有訂閱（endpoint+keys 一致），應轉移（刪除舊 Member 的列）而非 FORBIDDEN。
  3. A4-1 的撤銷標記同時讓 push 也 SKIPPED，並在解綁／停權時刪除裝置。
  4. 推播 payload 可只帶「你有一則新通知」，細節開網頁後在有效 session 下讀取（降低裝置外洩面）。
- **Regression test**：登出後 `pushSubscription.count({memberId})` 為 0；A 的 endpoint 由 B 註冊後屬於 B；撤銷標記後 PUSH delivery 為 SKIPPED。

#### A4-4. 推播 action token 不檢查中央身分狀態

- **嚴重度**：中低　**可信度**：高　**分類**：程式碼已確認
- **位置**：`action-tokens.server.ts:186`（壽命 3 天）、:192-207（只存 SHA-256）、:223-247（原子消耗，同一通知其他 token 一併作廢）；`act.server.ts:287-310`；`booking-topics.ts:64-109`（`canAnswer` 只檢查：本人參與者、尚未回覆、未過期、會議未開始、狀態 PENDING/CONFIRMED）；`routes/api/notifications/act.ts:328-361`（只接受 POST、`application/json`、無 cookie）。
- **它授權什麼**：以通知收件人的身分執行 `acceptBooking`／`declineBooking`（建立行事曆事件、確認會議並通知主辦人）。實際可用期 = min(3 天, 參與者 `expiresAt`（≤24 小時，`booking.functions.ts:59`）, 會議開始前)。單次使用：是。
- **不檢查**：Member 是否仍綁定、中央是否停權、session 是否存在（設計上「不用 cookie」）。
- **影響**：停權者（或 A4-3 情境下同裝置的下一位使用者）可在通知上直接接受／婉拒，最長約 24 小時內有效。影響範圍限於該筆邀約。
- **既有控制**：token 256-bit、單次、伺服器重驗狀態、GET 405、郵件連結只開頁面（GET 不改狀態，已確認 email 內容只有網站 URL）。
- **建議修法**：`performAction` 在 `declared.authorize` 前檢查收件 Member 仍綁定且無撤銷標記／`identityObservedAt` 在門檻內；登出時作廢該 Member 未用 token（`updateMany usedAt`）。
- **Regression test**：撤銷標記後以有效 token POST → 403/410 且 booking 未改變。

#### A4-5. 已排隊通知、提醒與新邀約不檢查收件人狀態

- **嚴重度**：低～中　**可信度**：高　**分類**：程式碼已確認
- **位置**：`delivery.server.ts:63-141`（僅檢查 `activeUntil`、24 小時 stale、偏好、勿擾）；`reminders.server.ts:84-146`（提醒對象 = `event.memberId`，無狀態篩選）；`booking.server.ts:20-22, 41-44`（停權但仍綁定的 Member 仍可被邀約）。
- **影響**：已排隊者最多再送 24 小時（`giveUpAfterMs`）；**新產生**的提醒／邀約則無限期持續產生並經 A4-1/A4-3 送出。停權者也繼續出現在可預約名單中，邀約人看不出對方已離開。
- **建議修法**：與 A4-1 共用撤銷標記；`bookableMemberWhere` 排除已撤銷者；`notify()` 規劃階段即排除。
- **Regression test**：撤銷標記 Member 不在 `listBookableRecipients`；對其 `requestBooking` 回 NOT_FOUND；`queueReminders` 不為其建立通知。

---

## Part B — 獨立搜尋

### B1. 解除綁定不切割 Member 私有資料；改綁後前一人可持續讀取新綁定者資料

- **嚴重度**：中　**可信度**：高（需管理員操作觸發）　**分類**：程式碼已確認
- **位置**：`src/features/members/server/member-account-merge.server.ts:270-281`（解綁／綁定只更新 `centralIssuer/centralSubject/notificationEmail/notifyLevel`）；`member-accounts.functions.ts:156-202`。未處理：`PushSubscription`、`CalendarFeed`、`NotificationActionToken`、站內通知、行事曆事件、預約、通知偏好。
- **前提**：管理員把帳號 P 綁到 Member M（P 使用期間開了推播或建立 ICS），之後解除並改綁給 Q（綁錯更正、交接個人檔案、重用職位頁等皆屬需求中描述的正常操作，:73-74）。
- **可達路徑**
  1. P 的推播裝置仍屬 M → Q 的所有通知（含邀約 action token）推到 P 的裝置。
  2. P 的 ICS URL 仍對應 M → 外部行事曆持續拉到 Q 的行程、地點、會議連結、備註。
  3. 反向：Q 登入後可看到 P 留在 M 上的行事曆事件、預約歷史、站內通知。
- **影響**：跨人機密性破口；Q 完全不知情。
- **既有控制**：解綁清掉 `notificationEmail`（因此 email 不會寄錯人）；操作留稽核紀錄。
- **建議修法**：`linkAccount` 在 subject 變更（含設為 null）時，同交易刪除 `PushSubscription`、`CalendarFeed`、未用 `NotificationActionToken`；UI 明確提示行事曆／預約／通知是否保留或另行處理。
- **Regression test**：建 M+push+feed → 解綁 → 兩者 count 為 0；改綁另一 subject 後舊 feed 404、舊 endpoint 不在 M 名下。

### B2. 成員以同 slug 建立「翻譯」冒充或改名他人文章

- **嚴重度**：中　**可信度**：高　**分類**：程式碼已確認
- **位置**：`src/features/content/server/content-admin.functions.ts`
  - :646-653：`create` 時只拒絕「slug 歷史屬於另一個目前 slug 不同的文章」；若受害文章目前就是此 slug，`entry.post.slug !== change.slug` 為 false → 允許。DB 唯一鍵是 `(kind, slug, locale)`（`schema.prisma` Post），因此可建立同 slug、另一語言的文章，自動成為受害文章的「翻譯版本」。
  - :629-667：`update` 改 slug 時，`group` = 同 kind 同 slug 的所有文章（包含受害者的，**不論是否已發布、不論作者**），`renamed = group - self`。
  - :862-867：對 `renamed` 直接 `updateMany` slug，**沒有 `canEditPost`、沒有 status 條件**。
  - `public-posts.functions.ts:205-221`：公開頁以 slug 取所有已發布語言版本，再 `preferLocale`。
  - `listAdminContent`（:287-366）：成員看自己的文章時，`versions` 會列出同 slug 其他語言版本的 `title`／`status`（他人草稿標題外洩）。
- **前提**：任一具 `website:member` 的成員；受害者是另一位成員或編輯的部落格文章。
- **可達路徑**：直接呼叫 `changeAdminContent`：
  1. `{action:"create", kind:"blog", locale:"en", slug:"<受害 slug>", ...}` → 成功（作者為自己）。
  2. `{action:"publish", ...}`（成員可直接發布自己的部落格，需求 :93）→ `/en/blogs/<slug>` 顯示攻擊者內容，作為受害文章的英文版。
  3. `{action:"update", id:<自己>, slug:"<任意新 slug>"}` → 受害者（含已發布）文章 slug 被改，舊網址 301 到攻擊者選的新網址。
- **影響**：內容完整性與歸屬冒充（以他人文章的網址／語言切換發布自訂內容）、改他人公開網址、窺見他人草稿標題與狀態。
- **既有控制**：advisory lock、版本號、slug 歷史轉址；成員只能編輯自己列名的文章（但 slug 群組改名繞過此檢查）。
- **建議修法**
  1. `create` 若同 kind 同 slug 已有任何文章，一律 `DUPLICATE_SLUG`；建立翻譯只能走 `translate` action（已檢查 `canEditPost` 來源）。
  2. 改名時對 `renamed` 每一筆檢查 `canEditPost`；任何一筆不可編輯即拒絕。
  3. 清單的 `versions` 對成員只回自己可編輯的版本。
- **Regression test**：成員 B 以 A 的 slug 建立另一語言文章 → DUPLICATE_SLUG；B 的翻譯群組含 A 的文章時改 slug → FORBIDDEN 且 A 的 slug 不變。

### B3. `/login?returnTo=` 開放重導

- **嚴重度**：低　**可信度**：高　**分類**：程式碼已確認
- **位置**：`src/routes/login.tsx:5-9`（只檢查 `startsWith("/") && !startsWith("//")`）；`src/features/auth/pages/login-page.tsx:38`（已登入時 `href={returnTo}`）。
- **可達路徑**：`/login?returnTo=/%5Cevil.example`（`/\evil.example`）或含 tab 的 `/%09/evil.example`；瀏覽器把 `/\` 視為 `//`、URL 解析會去除 tab → 已登入使用者點「進入網站管理」即被帶到外站。未登入路徑會再經 `safeReturnPath`（`identity.server.ts:213-223`，擋反斜線與控制字元）→ 安全。
- **影響**：釣魚跳板（需使用者已登入並點擊）。
- **建議修法**：`login.tsx` 直接重用 `safeReturnPath`（或同等規則：拒絕 `\`、控制字元，並以 `new URL(path, origin).origin === origin` 驗證）。
- **Regression test**：`/\x`、`/\t/x`、`//x`、`/%5C%5Cx` 皆被正規化為 `/workspace`。

### B4. 推播 action 端點的 rate limit 可被繞過／耗盡

- **嚴重度**：低　**可信度**：中　**分類**：程式碼已確認（Traefik／Cloudflare 是否覆寫 XFF：正式設定待查）
- **位置**：`src/routes/api/notifications/act.ts:338-343` 以 `x-forwarded-for` 第一段作為 client key；全站共用上限 600 次／10 分鐘。`deploy/server.mjs:10-24` 已有可信的 `request.ip`（來自受信 proxy 的 `cf-connecting-ip`），但此路由沒用。
- **影響**：每次換 XFF 即可繞過每客戶端 30 次；600 次無效請求即可讓全站推播按鈕 10 分鐘不可用（使用者仍可在網頁操作）。token 不可猜，不影響授權。
- **建議修法**：改用 `request.ip`／`cf-connecting-ip`（僅受信 proxy）；全站上限只計入通過形狀檢查的 token，或改為較高門檻＋邊界 WAF。
- **Regression test**：不同 XFF 但同 `cf-connecting-ip` 第 31 次回 429。

### B5. 公開與內部 server function 無伺服器端配額

- **嚴重度**：低　**可信度**：中　**分類**：程式碼已確認；Cloudflare／Traefik 規則正式設定待查
- **位置**：`public-search.functions.ts:21-95`（每次對 post body 做 `ILIKE %q%`，最多 4 個查詢、未登入可呼叫、無 rate limit）；全 repo 只有 booking（每日 10 筆／同人 3 筆，`booking.server.ts:200-214`）、推播裝置與測試推播、act 端點、Crossref（全域單一鎖）有限制。
- **影響**：需求 :373 要求超額回 429 與 Retry-After；目前僅靠邊界。Crossref 全域鎖（`crossref.server.ts:42`）可讓一名成員阻擋其他人查 DOI（可用性）。
- **建議修法**：在 request middleware 加 per-IP／per-member token bucket（至少搜尋、登入起始、寫入類 server function）。

### B6. 成員可讀全部成員姓名與草稿成果標題

- **嚴重度**：資訊　**分類**：程式碼已確認
- **位置**：`post-taxonomy.functions.ts:77-112`：`requireMember` 即回傳所有 Member（含未公開）`id/displayName` 與最多 500 筆 Publication（不分狀態）`title/year/type`。
- **影響**：內部使用者可見草稿成果標題；需求 :254 要求草稿不外洩，若成果草稿被視為敏感則需限縮。
- **建議**：Publication 選項限 `PUBLISHED` 或本人可編輯者。

### B7. 內部自訂頁會進 Umami

- **嚴重度**：資訊　**分類**：程式碼已確認
- **位置**：`src/features/analytics/lib/tracker.ts:43`：排除清單只有 `/workspace|login|access|auth|calendar-feed`；`/zh/pages/<internal-slug>` 會被計數，Umami 追蹤器預設送 `document.title`。
- **建議**：對 `visibility === "INTERNAL"` 的頁面不輸出 tracker（`__root.tsx:138` 的 `trackDocument` 判斷可加條件）。

### B8. 精選成果權限與需求不一致

- **嚴重度**：資訊　**分類**：程式碼已確認
- **位置**：`publication-admin.functions.ts:544` `requireEditor`；需求 :100 寫「由網站管理員…直接切換」。請確認哪一個是預期。

### B9. 正式設定待查

- CSP：Portal `deploy/k8s/README.md:45` 表示 sidecar 的 script／resource CSP 仍為 report-only；Web 本身不送 CSP／HSTS／frame 標頭（只靠 sidecar）。富文字已經伺服器端清理（`sanitizeRichHtml`），但 CSP 尚未成為第二道防線。
- ICS token 在 URL path（`/calendar-feed/<token>.ics`）：需確認 Cloudflare／Traefik access log 不記錄完整 path（需求 :374 禁止記錄秘密 ICS URL）。
- 寄信 Worker 白名單是否會在帳號停用／換信箱時移除舊地址（A4-1 的外部緩解）。
- 公開 HTML 未設 `Cache-Control`（只有 detail 與 workspace 為 `private, no-store`）；需確認 CDN 不快取 HTML，否則 SSR 中的登入狀態（`getPublicAuthStatus`）可能跨使用者。

---

## 已排除（附阻擋程式碼）

| 項目 | 結論 | 依據 |
|---|---|---|
| Server function CSRF | 已排除（POST） | `src/start.ts:18-23` 對所有 `serverFn` 掛 `createCsrfMiddleware`；`test/ssr.smoke.mjs:31-44` 驗證 Origin 為外站、`Sec-Fetch-Site: cross-site`、**完全沒有標頭** 三種 POST 皆 403。GET server function 皆為唯讀（逐一檢查；唯一副作用是 `currentIdentity` 依自身 session 自動建 Member／同步快照，非攻擊者可控）。`/auth/logout` 為 POST＋`sameOriginRequest`（`same-origin.ts`）。限制：未能讀 TanStack 原始碼，結論依測試推論。 |
| GET 變更狀態／郵件掃描器 | 已排除 | email 只含網站 URL（`notification-content.ts`）；預約接受／婉拒只有 POST server function 與 POST `/api/notifications/act`（GET 回 405，`act.ts:332-336`）。 |
| OIDC 正確性 | 已排除 | PKCE S256、state、nonce（`identity.server.ts:225-248, 261-266`）；交易 cookie 先清再驗證、10 分鐘期限（:254-258）；精確 callback origin+path（:252）；`iss` 比對（:275）；UserInfo 帶預期 `sub`（:279, :336）；`email_verified` 與網站角色必備（:283）。角色只取 UserInfo 的 `hsulab_roles` 且只認 `website:*`（:297-302），Portal 對 Web client 另行過濾（Portal `oidc.ts:263-270`）。refresh `invalid_grant` 清 session，其他錯誤 fail-closed 為 unavailable（:193-201）。 |
| Session cookie | 已排除 | `__Host-` 前綴、`Secure`、`HttpOnly`、`SameSite=Lax`、`Path=/`（:134-167）；30 天 cookie 但每 30 秒／5 分鐘回 Portal 驗證；登出撤 refresh token 並走 Portal end-session。 |
| 離線授權期限（session 部分） | 已排除 | Portal 失聯時快取不延長（:330-332），退避期間回 unavailable，`requireLevel` 轉 UNAVAILABLE（`permissions.server.ts:32`）。**但 feed／推播 token／通知不受此約束（見 A3、A4）。** |
| 預約 IDOR | 已排除 | `acceptBooking/declineBooking/cancelBooking` 以 `(bookingId, memberId)` 查參與者，`withdraw/invite` 檢查 `requesterId`（`booking.server.ts:353-604`）；memberId 一律來自 session（`member-guard.server.ts:6-13`）。他人行事曆只回公開事件標題／地點與 busy 區間，notes/url 不出伺服器（`booking-availability.server.ts:185-196`），屬已核定設計。 |
| 事件／時段／通知 IDOR | 已排除 | `events.server.ts:128,163`、`availability-settings.server.ts:159`、`inbox.server.ts:114-126`、`preferences.server.ts:173-191` 皆帶 `memberId`。 |
| 成員欄位升權（mass assignment） | 已排除 | `ownChangeSchema` 為 `strictObject` 且不含 `isListed/slug/central*`（`member-admin.functions.ts:180-186`）；`normalizeMemberProfile` 用非 strict object 但會剝除未知欄位；角色不存於 Web。照片：本人或管理員（`member-photo.functions.ts:41-52`）。 |
| 內容／成果物件授權 | 已排除（B2 除外） | 成員限部落格且依「已儲存作者」判定（`permissions.server.ts:68-83`、`content-admin.functions.ts:139-141, 610-616`）；成果同理（`publication-admin.functions.ts:551`）；成員不能改成果 slug（:648-650）、只能把自己連為作者（`publication-author-link.functions.ts:48-50`）。 |
| 管理功能 | 已排除 | 成員管理、帳號綁定、成員刪除、目錄、SEO、預約政策皆 `requireAdmin`／`identityLevel === "admin"`；分析為 editor 以上。 |
| 草稿／內部頁外洩（搜尋、sitemap、導覽、詳情、媒體） | 已排除 | 搜尋只取 PUBLISHED、自訂頁另限 PUBLIC（`public-search.functions.ts:48-86`）；sitemap 同（`sitemap.server.ts:61-99`）；導覽限 PUBLISHED+PUBLIC（`page-navigation.functions.ts:8`）；內部頁需網站角色（`public-detail.functions.ts:46-51`），舊 slug 只轉址 PUBLIC 頁；文章詳情只取 PUBLISHED（`public-posts.functions.ts:204-224`）；未公開成員照片只給本人／管理員（`media/members/$id/$kind.ts:28-35`）。repo 無 RSS 路由。 |
| SSR／API 私人資料快取 | 已排除（CDN 行為見 B9） | 所有 workspace 路由與受保護 server function 設 `private, no-store`；SW 不快取（`workspace-sw.js:1-3`）。 |
| 登入流程 returnTo（`/auth/login`） | 已排除 | `safeReturnPath` 擋 `//`、`\`、控制字元、長度（`identity.server.ts:213-223`）；問題只在 `/login` 頁的按鈕（B3）。 |
| Push endpoint SSRF | 已排除 | `isPushEndpoint` 白名單（`web-push.server.ts:157-175`）。 |
| Action token 猜測／重放 | 已排除 | 256-bit、SHA-256、原子單次消耗（`action-tokens.server.ts:223-247`）。 |
