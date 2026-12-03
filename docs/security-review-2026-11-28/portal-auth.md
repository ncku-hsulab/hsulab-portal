# Portal 身分／授權安全審查（apps/api）

- Repo：`/home/user/hsulab-portal`，commit `07e50f28f5a6bf08bdf190fb5f4675da2e9ac502`
- 方式：唯讀原始碼追蹤（未執行、未修改、未對正式站送流量）。行號以該 commit 為準。
- 分類：**程式碼已確認**（code path 實際存在且已追蹤）／**正式設定待查**（取決於 Cloudflare、Traefik、部署值或未入 repo 的政策）／**已排除**（檢查後有阻擋程式碼）。
- 參考：`AGENTS.md`、`devtools/AGENTS.shared.md`、`REQUIREMENTS.md` §3、§5、`docs/SECURITY-REVIEW-2026-10-08.md`。

## 摘要

| ID | 嚴重度 | 標題 | 分類 |
| --- | --- | --- | --- |
| A1 | Low（可信度高） | 寄發登入碼時讀 email 未鎖，可在 email 變更 commit 前後產生「寄往舊地址且未作廢」的驗證碼 | 程式碼已確認 |
| A1b | Low | email 變更不作廢 pending MFA challenge | 程式碼已確認 |
| A1c | Low（穩定性） | 登入碼驗證與 email 變更鎖順序相反，可能 deadlock → 500 | 程式碼已確認 |
| A2 | Medium（可信度高） | 未驗證者可耗盡受害者每日 10 次碼配額並燒掉當前碼，鎖住 email 登入與 email 重新驗證 24h | 程式碼已確認；Cloudflare 規則待確認 |
| A2b | Low–Medium | `/auth/email/start` 回應時間洩漏帳號是否存在（同步寄信） | 程式碼已確認 |
| B1 | Medium | 重新驗證 TOTP／復原碼失敗計數為 check-then-act，並發請求可繞過 5 次／15 分鐘上限 | 程式碼已確認 |
| B2 | Medium（隱私） | 成員自建的 OIDC client／閘道路由可在無同意畫面下取得任何受准成員的 email、姓名、username | 程式碼已確認；是否接受屬政策 |
| B3 | Low–Medium | 個人 access token 預設永不過期，且不隨「登出全部」、email 變更、MFA 重設而撤銷 | 程式碼已確認 |
| B4 | Low–Medium（政策分歧） | 已啟用 TOTP 的帳號只用 email 碼即可取得「近期驗證」，進而停用 TOTP；與 REQUIREMENTS §3.3 文字不符 | 2026-12-03 使用者確認一種方法即可；REQUIREMENTS §3.3 已改，結案 |
| B5 | Low | sign-in 碼與 reauth 碼同表無 purpose，可互換使用 | 程式碼已確認 |
| B6 | Low | 公開端點全域限流（OAuth 300/分、Passkey 1000/分）可被單一來源耗盡造成全站登入 DoS；記憶體限流每副本獨立、可被 `hits.clear()` 重置 | 程式碼已確認；Cloudflare 待確認 |
| B7 | Low（條件式） | 閘道路徑規則以 Traefik 大小寫敏感前綴比對；預設 PUBLIC、子路徑較嚴時，上游若大小寫不敏感或吃 `;` 參數可繞過 | 正式設定待查 |
| B8 | Info | 管理員為扁平權限：任一 admin 可授予 admin、降級／停用其他 admin、改他人 email、重設他人 MFA；角色授予不需近期驗證 | 程式碼已確認；屬已核定政策 |
| B9 | Low | 管理員 email 變更連結不檢查目標狀態，也不在確認時重查發起者仍為 admin | 程式碼已確認 |
| B10 | Info | OIDC refresh token 不輪替（無重用偵測），僅限 confidential client，綁中央 session | 程式碼已確認；接受風險 |
| 已排除 | — | CSRF、session fixation、OIDC redirect/PKCE/code 重用、forward-auth header 偽造、IDOR（sessions/tokens/mail/notifications/favorites）、mass assignment、open redirect、停權檢查等 | 見 §C |

---

## Part A — 兩個先前發現的獨立驗證

### A1　Email 變更 vs 登入碼（OTP）競態

**結論：部分確認。** 「issue 與 change 的競態」存在，但可利用窗口很窄，加上冷卻與每日配額，實際風險為 Low。「change 與 verify 的競態」已被既有控制擋下。「change 與 pending MFA」有缺口，但前提是攻擊者已有第二因素。

#### 相關程式碼
- `apps/api/src/features/auth/routes.ts:37-42`：`db.user.findFirst(...)` 在交易外讀出 `user`（含 `email`），再 `issueEmailCode(db, config, mailer, user)`。
- `apps/api/src/features/auth/email-code.ts:26-50`：Serializable 交易只讀寫 `EmailChallenge`，**沒有鎖或重讀 `User`**。`:57` `mailer.sendCode(user.email, ...)` 用的是交易外讀到的舊值。
- `prisma/schema.prisma:263-274`：`EmailChallenge` 只有 `userId`，沒有 `email`、`purpose` 或版本欄位。
- `apps/api/src/features/account/email-change.ts:275-311`：`applyEmailChange` 先 `SELECT ... FROM "User" ... FOR UPDATE`，再更新 email、撤銷 session、`emailChallenge.updateMany({ consumedAt: null } → now)`。這筆交易用預設 Read Committed，不是 Serializable。
- `apps/api/src/features/account/reauth-routes.ts:262`：`issueEmailCode(db, config, mailer, auth.user)`，其中 `auth.user` 也是交易外讀到的值。

#### (1) change vs issue
- **可達路徑**：issue 端在 `routes.ts:38` 讀到 `email=old`。此時 apply 交易拿到 User 鎖、更新 email，並執行 `emailChallenge.updateMany`；這個語句在 Read Committed 下看不到 issue 端尚未 commit 的 insert。issue 交易之後 insert challenge 並 commit，碼寄到 old。apply 只作廢它執行當下已存在的 challenge，所以這筆新 challenge 仍有效。`checkEmailCode`（`email-code.ts:96-128`）只依 `userId` 取最新 challenge，攻擊者可在 `/auth/email/verify` 用 username 登入。
- SSI 不提供保護：只有 issue 是 Serializable，apply 是 Read Committed，PostgreSQL 不會偵測兩者之間的 rw 衝突。
- **前提**：攻擊者控制舊信箱（換 email 的常見原因正是舊信箱外洩），且請求要剛好落在 apply 交易的毫秒級窗口內。冷卻 60 秒、每日 10 次（`email-code.ts:7-8`）讓攻擊者每天最多 10 次機會。apply 的時間點攻擊者無從得知：新地址的碼寄到新地址，舊地址只在 commit 之後才收到通知。
- **影響**：違反 REQUIREMENTS「作廢寄往舊地址的登入碼」。若帳號未啟用 TOTP，攻擊者可在變更後取得完整 session（30 天）。
- **嚴重度**：Low。**可信度**：高（程式碼路徑確定，發生機率低）。

#### (2) change vs verify — 已排除（既有控制足夠）
- verify 交易 `routes.ts:73-78` 用 `updateMany({ id, consumedAt: null, expiresAt > now })` 原子消耗 challenge：
  - apply 先 commit：challenge 已作廢，`count=0`，回 401。
  - verify 先拿到 User 鎖：session 先建立，apply 之後 `session.updateMany(revokedAt: null)` 在 Read Committed 下會看到並撤銷它。self 變更時 `keepSessionId` 是受害者自己的 session，攻擊者的不會被保留。
- self 變更碼 `checkSelfCode` 在交易外檢查，但 `applyEmailChange:280-284` 在 User 鎖下重查 `consumedAt`、`expiresAt` 與 `user.email === change.oldEmail`，可擋重放與交錯。

#### (3) change vs pending MFA — 缺口（Low）
- `applyEmailChange` 沒有處理 `MfaChallenge`（`email-change.ts:293-311` 只處理 `emailChange`、`session`、`emailChallenge`）。`mfa-routes.ts:34-42`、`:67-75` 驗證時只看 `consumedAt`、`expiresAt`、`user.status`。
- **可達路徑**：變更前用舊地址的碼通過第一因素，得到 5 分鐘的 MFA cookie。受害者變更 email 後，攻擊者仍可完成 TOTP，`createSession` 會在變更之後建立新 session。
- **前提**：攻擊者也持有 TOTP 或復原碼，實際少見。對照：`account/mfa-routes.ts` 停用 TOTP 與 `admin/security-routes.ts` 重設 MFA 時都有 `mfaChallenge.deleteMany`，只有 email 變更漏了。

#### (4) self vs admin 路徑
- self（`email-routes.ts:141-171`）：`keepSessionId = auth.sessionId`，撤銷其他 session。
- admin（`email-routes.ts:254-276`）：`applyEmailChange(..., null, null)`，撤銷全部 session，也作廢 `EmailChallenge` 與其他 `EmailChange`。**admin 路徑確實會作廢 challenge 與 session**；OIDC refresh／UserInfo 透過 `centralSessionActive` 失效，閘道經 `gateway_auth_session` trigger 遞增 generation。
- 兩條路徑都有 (1) 的競態與 (3) 的 MFA 缺口。
- A1c（穩定性）：verify 交易先鎖 challenge 列（`routes.ts:74`），再 `user.update` 等待 User 列；apply 先 User `FOR UPDATE`，最後才更新 challenge 列。兩者鎖順序相反，可能 deadlock（40P01）。PostgreSQL 會中止其中一方，由 `app.onError` 回 500，不構成安全問題。

#### 修法評估
1. **Row lock（建議，最小變更）**：在 `issueEmailCode` 交易開頭執行 `SELECT "email","status" FROM "User" WHERE id=$1 FOR SHARE`（或 `FOR UPDATE`），寄信改用**鎖內讀到的 email**，不用參數傳入的值，並在鎖內重查 `status <> 'DISABLED'`。
   - `FOR SHARE` 與 apply 的 `FOR UPDATE` 互斥：issue 先拿鎖時，apply 等 issue commit 後再作廢這筆 challenge；apply 先拿鎖時，issue 讀到新 email。
   - 與 Serializable 並存沒有問題。
   - 殘餘情況：issue commit 之後、寄信之前 apply 才 commit，信會寄到舊地址，但碼已作廢，無害。
   - 同時在 verify 交易開頭先鎖 User，與 apply 的鎖順序一致，可消除 A1c。
2. **email／版本綁定（縱深防禦）**：`EmailChallenge` 新增 `email String?`（或 `User.securityVersion Int` 加上 `EmailChallenge.userVersion Int?`）。issue 時寫入鎖內讀到的值；verify 交易在 User 鎖下要求 `challenge.email = user.email`。
   - 既有資料相容性：欄位設為 nullable。碼只有 10 分鐘 TTL，部署時可直接拒絕 `email IS NULL` 的列，代價只是部署當下進行中的碼失效，使用者重寄即可；或只在部署後 10 分鐘內接受 NULL。
   - 配額以 `createdAt` 計數，不受影響。
   - 同一 migration 加 `purpose` 欄位（`SIGN_IN`／`REAUTH`），可一併處理 B5。
3. `applyEmailChange` 交易內加上 `tx.mfaChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: now } })`（或 `deleteMany`）。

**Regression tests**（可放在 `apps/api/test/email-change.integration.ts`）
- 以 DB barrier（兩個連線，用 advisory lock 控制先後）模擬：issue 在讀 user 後暫停 → apply commit → issue 繼續。斷言新 challenge 不可用於 `/auth/email/verify`，且寄信對象為新地址或根本不寄。
- 已有 pending MFA challenge 時執行 apply，之後 `/auth/mfa/verify` 應回 401 `mfa_expired`。
- 並發執行 verify 與 apply 各 50 次：不應出現 500 或 deadlock，也不應在 apply 之後殘留未撤銷的 session。

---

### A2　公開 send-code 耗盡受害者配額

**結論：確認。** Medium，可信度高。

- **程式碼**：
  - `features/auth/routes.ts:29-45`：未驗證者可用 username 或 email 觸發寄碼，`status != DISABLED`，所以 PENDING 帳號也適用。
  - `email-code.ts:7-8, 28-36`：每帳號冷卻 60 秒、24 小時滾動 10 次，存在 DB（`EmailChallenge` 計數），跨副本共用。
  - `reauth-routes.ts:247-267`：reauth 呼叫同一個 `issueEmailCode`，**沒有獨立預算**。
  - `email-code.ts:102-128`：`checkEmailCode` 只看最新一筆 challenge，任何人都能用 username 在 `/auth/email/verify` 送 5 次錯誤碼燒掉它。
- **來源層級限流**：程式內**沒有**任何依 IP 或來源的限流（`/auth/email/start`、`/auth/email/verify` 都沒有呼叫 `createRateLimiter`）。repo 內也沒有 Traefik `rateLimit` middleware（`deploy/` 搜尋不到）。Cloudflare WAF／rate rules 不在 repo：**待確認**。
- **可達路徑**：攻擊者知道 username（username 可能公開在網站成員頁或 Git 等處）。每 60 秒送一次 start，約 10 分鐘用完當日配額，再對最新碼送 5 次錯誤 verify。之後 24 小時內，受害者的 email 登入與 email 重新驗證都會失效，可每天重複；受害者信箱同時收到 10 封碼信。
- **影響**：只有 email 登入方式的帳號（REQUIREMENTS：Passkey 為「建議」）會被完全鎖住。PENDING 帳號無法啟用。已登入但需要「近期驗證」的操作只能改用 Passkey 或 TOTP。
- **既有控制**：DB 配額（防大量寄信到同一信箱）、統一的 `{ok:true}` 回應、每個碼 5 次嘗試、8 位數碼（每日猜中機率約 50/10^8）。
- **建議修法**：
  1. 將配額拆成「公開登入」與「已登入 reauth」兩個預算，可依 `purpose` 欄位或 session 區分。reauth 需已登入，可給獨立的小額配額。
  2. 公開端點加來源層級限流：在 Cloudflare 對 `/api/v1/auth/email/*` 設 rule，app 內再用 DB 或 Redis 的 per-IP 計數（記憶體版在 2 副本下各自計數）。
  3. 燒碼防護：失敗次數綁定「來源 + 帳號」，不要讓匿名失敗直接作廢受害者的碼；或讓 verify 也需要 start 回傳的 opaque request id（綁瀏覽器 cookie），使第三方無法對受害者的碼計次。
  4. 配額用盡時通知帳號本人，或給予例外解除路徑。
- **Regression tests**：同一帳號匿名 start 10 次後，reauth start 仍應可成功（預算獨立）；同一 IP 對多個帳號 start 超過門檻應回 429，且回應一致不洩漏帳號存在；匿名 5 次錯誤 verify 不應使「本人 cookie 綁定」的 challenge 失效。

#### A2b　帳號枚舉（時間側通道）
- `routes.ts:42` 對存在的帳號 `await issueEmailCode`：執行 Serializable 交易，並**同步**以 `fetch` 呼叫寄信 Worker（`lib/mail.ts:69-76`，逾時 10 秒）。帳號不存在時只做一次查詢。回應內容相同，但延遲差距可達數百毫秒，可用來枚舉帳號；冷卻中的帳號不寄信，延遲較短，也能區分。
- `/auth/email/verify`（`routes.ts:61-69`）對不存在帳號直接回 401，存在帳號多兩次查詢，差異較小。
- 嚴重度 Low–Medium。修法：寄信移到回應之後非同步處理（佇列或 `waitUntil` 類機制），或對所有分支補齊固定延遲。Regression：統計存在與不存在帳號的回應時間分佈，差異應在門檻內。

---

## Part B — 獨立發現

### B1　Reauth MFA 失敗計數可被並發繞過（Medium，可信度高）
- **檔案**：`features/account/reauth-routes.ts:325-333` 在交易外 `auditEvent.count(failure, 15 分鐘)`，`:336-348` 才嘗試驗證，失敗後 `:352` 才寫入 failure audit。
- **前提**：攻擊者持有受害者的有效 session cookie（XSS、惡意程式、共用電腦），但沒有信箱、TOTP 或 Passkey。
- **路徑**：同時送出 N 個 `POST /api/v1/me/reauth/mfa/verify`，每個帶不同的 6 位數碼。每個請求都在任何 failure 寫入前讀到 `failures < 5`，所以全部會進入驗證。TOTP 接受 ±1 window（`lib/mfa.ts:66`），一次猜中機率約 3/10^6；之後每 15 分鐘可再送一批。`consumeSecondFactor` 對 TOTP 只做條件式 `updateMany`，不會序列化失敗的請求。復原碼路徑同樣不設上限。
- **影響**：取得「近期驗證」後可新增 Passkey（`account/passkey-routes.ts:150`）、停用 TOTP、建立永不過期的 access token、變更 email，從 session 竊取升級為持久接管。
- **既有控制**：登入時的 MFA 嘗試以 `mfaChallenge.attempts` 原子遞增（`auth/mfa-routes.ts:45-48`），不受影響；body limit 16KB。實際每批可送多少請求取決於 Cloudflare、Traefik 與 Node 的並發，**待確認**。
- **修法**：在交易內先鎖 User（`FOR UPDATE`），再於鎖內計數並**先寫入「attempt」列再驗證**；或在 `TotpCredential` 加 `failedAttempts` 與 `lockedUntil` 欄位並原子遞增，例如 `updateMany where failedAttempts < 5`。
- **Regression test**：用 `Promise.all` 送 50 個錯誤碼，最多只能有 5 個進入 `consumeSecondFactor`，其餘回 429。

### B2　成員自建 OIDC／閘道應用無同意即取得身分（Medium，隱私）
- **檔案**：
  - `idp/oidc.ts:449-509`：所有 client 一律自動完成 login 與 consent（「Registered first-party apps」），包含成員建立的 app。
  - `features/admin/apps-routes.ts:116-160`：成員可建立 OIDC app，自訂 redirect URI 與 `roles`。
  - `idp/oidc.ts:276-285`：claims 包含 email、name、preferred_username。
  - 閘道部分，`features/gateway/gateway.ts:247-304` 以 GET 自動發 code；`app-routes/routes.ts:208-270` 允許成員建立路由並指定任意上游；`gateway-access.ts:190-198` 將 `X-Auth-Request-Email`、`X-Auth-Request-User`、`X-Auth-Request-Preferred-Username` 傳給上游。
- **前提**：攻擊者具 member 角色，建立 OIDC app 或路由，把准入角色設為 `member`，再誘使其他成員點擊連結（頂層導向；SameSite=Lax cookie 會隨頂層 GET 送出）。
- **影響**：取得受害者的 email、姓名、username。成員自有 app 的 `hsulab_roles` 只回傳准入角色（`oidc.ts:254-262`，已有對策），但攻擊者可把准入角色設成 `admin`，再依登入成功與否判斷對方是否為管理員。沒有認證繞過，屬隱私與信任邊界問題。
- **既有控制**：`isReservedApp` 擋下第一方 client ID；成員自有 app 不回傳完整角色；`protocolUrl` 只允許 https 或 loopback。
- **修法**：成員自有（`owner` 非 admin）的 OIDC／SAML／路由在首次授權時顯示同意頁（POST 加 origin check），記錄「使用者 × app」的同意狀態；或至少要求管理員核准後才能 enable。這屬政策決定，**待確認**。
- **Regression test**：成員自有 client 首次 `/interaction/:uid` GET 應顯示同意頁，不能直接 303 回 redirect_uri；admin 自有 client 行為不變。

### B3　個人 access token 的生命週期（Low–Medium）
- **檔案**：
  - `features/access-tokens/routes.ts:37-44, 150-170`：`expiresAt` 可為 null（永不過期）。
  - `account/routes.ts:77-104`（revoke-all）、`account/email-change.ts:299-306`、`admin/security-routes.ts:84-93` 都只撤銷 `Session`，不處理 `AccessToken`。
  - `gateway/gateway.ts:40-53, 68-70`：token 只在 owner 狀態非 ACTIVE 或 `mfaRecoveryRequired` 時失效；完成恢復後會**重新生效**。
- **路徑**：攻擊者取得 session 與近期驗證（見 B1、B4）後，建立 `hsl_` token。受害者發現後執行「登出全部」、變更 email 或請管理員重設 MFA，token 仍然有效。
- **既有控制**：受害者可在 `/me/access-tokens` 看到並撤銷；停用帳號會讓 token 失效；建立 token 需要近期驗證。
- **修法**：「登出全部」與 email 變更提供連帶撤銷 token 的選項，或預設撤銷；管理員 MFA 重設時撤銷該使用者的 PERSONAL token；個人 token 設最長期限（例如 1 年）。
- **Regression test**：MFA 重設並完成恢復後，舊 personal token 在 `buildAccessState` 中不應出現。

### B4　已啟用 TOTP 時只用 email 碼即可重新驗證（Low–Medium，政策分歧）
- **檔案**：`reauth-routes.ts:269-304` 的 email reauth 不檢查 TOTP；檔頭註解寫「approved 2026-11-26: one method is enough」。但 `REQUIREMENTS.md` §3.3 寫的是「已啟用驗證器時須同時輸入驗證器代碼或復原碼」，且 REQUIREMENTS 中找不到 2026-11-26 對此的核定紀錄。
- **影響**：持有 session 與信箱的攻擊者可直接停用 TOTP（`account/mfa-routes.ts:213-240`，只要求 recent）。
- **處理**：確認政策後擇一調整：更新 REQUIREMENTS，或讓 email reauth 在已啟用 TOTP 時要求兩者。**2026-12-03 使用者確認：一種方法即可。REQUIREMENTS §3.3 已改為「任一種即可」，程式不變，結案。**

### B5　sign-in 與 reauth 共用 challenge（Low）
- `EmailChallenge` 沒有 purpose 欄位。由 `/me/reauth/email/start` 觸發的碼可用於 `/auth/email/verify` 登入，反之亦然。目前寄送對象相同，直接風險低，但這讓 A1、A2 的配額與作廢邏輯更難推理。修法同 A1 修法 2 的 `purpose` 欄位。

### B6　全域限流與記憶體限流（Low）
- `auth/oauth-routes.ts:96-99`：OAuth start 全站 300 次／分鐘；`auth/passkey-routes.ts:37-40`：Passkey options 全站 1000 次／分鐘。單一來源即可耗盡，讓所有人無法用 GitHub／Discord 或 Passkey 登入。
- `notifications/act.ts:63-76`：`createRateLimiter` 存在記憶體中，2 個副本（`deploy/k8s/render.mjs:92`）各自計數；key 超過 10k 時 `hits.clear()` 全部清空，攻擊者可用大量 IP 或 key 重置計數。目前只用於 256-bit token 端點（email-change link、notification act），猜中風險可忽略，影響限於 DoS 或負載。
- 修法：加 per-IP 維度；全域上限改為 per-IP 上限加一個較高的全域上限；Cloudflare 規則**待確認**。

### B7　閘道路徑規則的比對語意（Low，條件式）
- `app-routes/gateway-config.ts:338-342, 423-432`：規則為 `Path(prefix) || PathPrefix(prefix/)`，大小寫敏感。`gateway-access.ts:176-178` 會拒絕 `%2f`、`%2e`、`//`、`..`，但不處理大小寫與 `;`。
- **前提**：route 的 `access` 為 PUBLIC（預設模式 PUBLIC），只對 `/admin` 設 SSO 或 TOKEN 規則，而上游對路徑大小寫不敏感（IIS、部分 Java、Windows 後端）或把 `;param` 視為路徑參數（Tomcat）。此時 `/Admin` 或 `/admin;x` 會落入預設 PUBLIC。
- 修法：檢查時拒絕含 `;` 的路徑；對規則前綴做不分大小寫比對（Traefik `PathRegexp` 搭配 `(?i)`）；或在 UI 警告「預設 PUBLIC 加較嚴子路徑」的組合。**正式設定待查**：需確認實際有哪些路由採用這種組合。

### B8　管理員權限模型（Info）
- `admin/users-routes.ts`：PATCH 角色與狀態只要求 `hasAdminRole`，不要求近期驗證；只阻擋「最後一位 active admin」。任一 admin 可對其他 admin 執行降級、停用、email 變更（`email-routes.ts:201-223`）與 MFA 重設（`security-routes.ts:64-117`）；先重設 MFA 再改 email，即可接管另一個 admin 帳號。
- 這符合 REQUIREMENTS §3.2「管理介面讀寫以有效 session 與角色為準」，屬已核定政策，但 admin session 一旦遭竊，影響即為全部帳號。建議至少對「授予 admin」、「改他人 email」、「重設他人 MFA」要求近期驗證（現有 `isRecentSignIn` 機制即可），並通知所有 admin。
- **角色授予路徑**：只有 admin 能建立或修改 `UserRole`（`users-routes.ts` 的 create、patch）。成員自建 app 或路由的 `accessRoles`、`directoryRoles` 只能限制自己 app 的准入，不會授予角色（`app-routes/store.ts:136-138` 只驗證角色存在）。**沒有發現自我授權路徑。**

### B9　管理員 email 變更連結（Low）
- `email-change.ts:241-255` 的 `changeForLink` 與 `applyEmailChange` 不檢查目標 `status`；24 小時內若發起者被降級或停用，連結仍有效。屬權限撤銷時效問題。建議確認時重查 `requestedById` 仍為 ACTIVE admin，目標不是 DISABLED。

### B10　OIDC refresh token（Info）
- `idp/oidc.ts:186-191`：`rotateRefreshToken: false`，沒有重用偵測；refresh token 只發給 confidential client（`oidc.ts:76-80`；DB client 也由 `application-sso/contracts.ts:39-42` 限制）。每次使用都會經 `findAccount` 檢查 `centralSessionActive`。REQUIREMENTS 要求「重用偵測按函式庫能力設計」，目前選擇不輪替，建議記為接受風險或改為輪替。

---

## C. 已檢查並排除（含阻擋程式碼）

| 項目 | 阻擋程式碼 |
| --- | --- |
| CSRF（/api/v1 狀態變更） | `app.ts:93-108`：非 GET 一律要求 `Origin === PUBLIC_ORIGIN`（缺 Origin 也拒絕）；例外的 `internal/mail`、`gateway-agent`、`notifications/act` 都只接受 bearer 或一次性 token，不讀 cookie。OIDC interaction POST 有 origin check（`oidc.ts:452`）。 |
| 有副作用的 GET | `gateway/authorize` 只發綁 route、state、session 的 code；state 由 agent 以自己的 `__Host-hsulab_gw_state` cookie 比對（`gateway-agent.ts:429-443`），第三方無法完成 login CSRF。OAuth callback 以 state cookie 比對（`oauth-routes.ts:135-162`）。 |
| Session fixation | 每次登入都產生新的 `sessionToken()`（`sign-in.ts`、`passkey-routes.ts`）；cookie 使用 `__Host-`、HttpOnly、Secure、Lax；MFA 中間 cookie 限 path；reauth 不建立新 session。 |
| OIDC redirect_uri／PKCE／code 重用／client auth | redirect 精確比對由 oidc-provider 處理，`protocolUrl`（`application-sso/contracts.ts:4-19`）禁止萬用字元與 fragment，http 只允許 loopback；PKCE 預設必要，public client 不可關閉（`oidc.ts:170-185`、`contracts.ts:43-49`）；code 一次性由 adapter `consume` 原子 `updateMany`（`oidc-adapter.ts:96-107`）；client 版本與輪替以 `hsulabSsoVersion` 讓舊 artifact 失效（`oidc-adapter.ts:41-53`）；grant 綁中央 session（`oidc.ts:477-508`）。 |
| id_token audience、claims 流到錯的 client | `findAccount` 依 `ctx.oidc.client` 計算 claims（`oidc.ts:221-286`）；網站 client 只收到 `website:*` 角色；member-directory 要求 `token.clientId === WEBSITE_DIRECTORY_CLIENT_ID` 與 `roles` scope（`member-directory.ts:36-45`）。 |
| Forward-auth header 偽造 | Traefik `trustForwardHeader: false`；`authResponseHeaders` 列出身分 header、Cookie、Authorization，Traefik 會先刪除再以 agent 回應覆寫（`gateway-config.ts:400-416`）；閘道 cookie 不傳給上游（`gateway-access.ts:61-86`）；`route.host !== request.host` 檢查（`:175`）。App 端的 X-Forwarded-For／CF-Connecting-IP 只在 socket peer 為 trusted proxy 時採用（`lib/device.ts:14-45`、`oidc.ts:308-331`）。entrypoint 的 `forwardedheaders.trustedips` 屬部署設定，**CNI 實際隔離待確認**（沿用 2026-10-08 報告的結論）。 |
| Access token scope | gateway 檢查 `record.routes.includes(route.id)`、到期、owner 仍可進入該路由（`gateway-access.ts:213-226`）；只在 TOKEN 或 SSO_OR_TOKEN 規則生效；建立時路由必須在 `tokenRoutes(roles)` 內（`access-tokens/routes.ts:118-136, 145`）。 |
| IDOR | sessions（`account/routes.ts:117-121` 以 userId 限定）、access tokens（`:revoke` 以 `ownerId` 限定）、notifications（`inbox.ts:95-118` 以 recipientId 限定）、push subscriptions（F2 已修）、favorites／opened（`directory/routes.ts:128-176` 以 `directoryWhere` 限定）、mail（`mailbox/routes.ts` 依 `mailboxWhere`、`manageableWhere` 及每封信的 placement 判斷，trash／purge 需 `manages`；relay 以簽章帶 sessionId，storage 端重查 session）、apps、links、icons、sso（`requireAppAccess` 與 `canManageApp`）、app routes（`manageableRoute`）。 |
| Mass assignment | 管理 API 一律用 `.strict()` zod schema 並逐欄映射；成員不能指定 `oidcClientId`（`apps-routes.ts:123`）或變更 owner（`:362`）。 |
| Open redirect | 後端 `back()` 只在 PUBLIC_ORIGIN 內導向；dashboard `safeReturnTo`（`apps/dashboard/src/lib/return-to.ts`）只放行 OIDC interaction、SAML SSO、gateway authorize 三種形狀；gateway `returnTo` 必須在該路由 host 上（`gateway.ts:233-245`）。 |
| 停權與恢復狀態檢查 | `isActiveSession`（`lib/security.ts:10-25`）用於 API、OIDC、SAML、gateway；email verify 在交易內 `status != DISABLED`；OAuth、Passkey、MFA 都要求 ACTIVE；gateway redeem 重查 user 與 session（`gateway.ts:342-363`）；access token 的 owner 要 ACTIVE 且非恢復中。 |
| WebAuthn | `userVerification: required`；challenge 一次性、綁 purpose 與 user（reauth 時）；counter CAS；reauth 只列出本帳號的 credential（`reauth-routes.ts:146-196`）。 |
| Recovery／MFA reset（F1） | 重設時設 `mfaRecoveryRequired`，restricted session 不帶角色（`http/context.ts:41-60`）；完成重新註冊後仍需重新登入。殘餘：控制 email 即可完成重新註冊並取回完整權限，前提是管理員先執行重設，見 B8。 |
| username 與 email 混淆 | username regex `^[a-zA-Z][a-zA-Z0-9._-]{2,31}$`（`http/contracts.ts:175-178`）不能含 `@`，`OR: [username, email]` 不會跨帳號命中。 |

## D. 跨服務信任（Website 從 Portal 信任什麼）
- 網站（`/home/user/hsulab-web/src/features/auth/server/identity.server.ts:275-290, 317-372`）用 openid-client 做 code flow，檢查 `iss`；aud 由函式庫驗證。之後以自己的 access token 呼叫 Portal UserInfo，信任 `email_verified === true` 與 `hsulab_roles`（只取 `website:*`），以 `(issuer, sub)` 綁定 Member，不依 email 自動連結。
- 因此 Portal 端的角色授予（只有 admin 能做）與 `findAccount` 的過濾，就是網站授權的根。B8（任一 admin session 遭竊即可授予 `website:admin`）會直接延伸到網站。
- member-directory 對 `website:admin` 開放查詢全站 ACTIVE／PENDING 帳號的 email（`member-directory.ts:72-95`），屬設計，但擴大了網站 admin 帳號遭竊時的影響。

## E. 待確認清單
1. Cloudflare 對 `/api/v1/auth/*`、`/interaction/*` 的 WAF 與 rate rules（A2、B1、B6）。
2. 「reauth 一種方式即可」（2026-11-26）是否為正式核定；REQUIREMENTS §3.3 需同步（B4）。
3. 成員自建 OIDC／SAML／路由是否需要同意頁或管理員核准（B2）。
4. 正式環境是否有「預設 PUBLIC＋較嚴子路徑」的路由，以及上游是否對路徑大小寫不敏感（B7）。
5. Pod CIDR trusted proxy 依賴的 NetworkPolicy 實際執行情形（沿用 2026-10-08 報告）。
