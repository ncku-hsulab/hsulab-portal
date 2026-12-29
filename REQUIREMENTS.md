# 專案 A：單一入口、統一帳號與基礎設施管理

## 2026-09-30 已確認的部署方向

2026-11-26：Portal 與網站透過共用寄信 Worker 使用 Resend，寄件人為 `noreply@hsulab.net`。已授權的應用可寄信到有效的收件地址，Portal 繼續要求帳號本人以一次性驗證碼驗證信箱。Cloudflare Email Routing 負責收信。

2026-10-02：使用者指定徐禕佑與張宏宇為正式管理員，不使用 local-admin；已選 Cloudflare Free Worker 寄信，寄件地址 `noreply@hsulab.net`，接受每位收件人逐一完成 Cloudflare destination 驗證。任意未驗證收件人不能寄送；不購買 Workers Paid。NAS 只需向 Worker 建立 HTTPS 出站連線，不依賴成大 IP 的入站 SMTP 或 PTR。兩位地址已在 Cloudflare 完成 destination 驗證；完整 outbox／worker、DNS 驗證與實際投遞仍須驗收，詳見 `RELEASE-READINESS.md`。

2026-10-08 approved deployment: GitHub hosted Actions builds and publishes cached immutable GHCR images and release metadata. Existing Flux controllers in K3s pull the promoted release metadata. The local release receiver serializes image preparation, stopped-writer backup Jobs, Prisma migration and readiness. Scheduled Kubernetes CronJobs produce hourly database and daily complete encrypted recovery copies on NAS. Production compute, PostgreSQL 17 and private RustFS remain on PVE `10.70.1.10`, VM 111 (`10.70.50.1`); NAS `10.70.0.46` stores backups. Actions has no NAS or cluster SSH credential. The existing `hsulab-nas-tunnel` name is retained with two K3s connectors and Traefik sidecars. Other infrastructure routes and existing NAS data/accounts/folder permissions are outside this change. See the Kubernetes runbook for runtime acceptance and recovery.

狀態：需求與架構草案，加上本機實作與 NAS 基礎部署；詳細可執行範圍見 `README.md` 與 `RELEASE-READINESS.md`。已確認：自行開發，禁止使用 authentik；第一版同時需要 OIDC、SAML 與 Traefik 前置驗證；portal dashboard 前後端分離，身份與管理後端採 Node.js／TypeScript、PostgreSQL／Prisma，透過明確版本化 API 溝通。新服務用 Bun 管理依賴；身份服務先以 Node.js 執行，Bun runtime 須另驗證協定套件相容性與安全性。使用者偏好以工具自動產生、檢查型別，避免手寫兩份資料庫與前後端契約。先前 Go 協定 PoC 已因方向變更移除；2026-10-02 已安裝 NAS 資料服務／Traefik／Tunnel／runners，並部署 Cloudflare 寄信 Worker；正式應用、NAS 管理員與 DNS 切換仍未完成。文中的數值為建議驗收目標，非現有系統測量結果。

## 1. 兩個專案與責任

| 專案 | 負責資料與功能 | 對另一方的依賴 |
| --- | --- | --- |
| A：portal | 中央 User、登入方式、session、角色與應用授權、應用目錄、第三方整合、infra 期望設定與同步紀錄 | 可選擇顯示網站摘要；網站故障不阻擋登入／infra |
| B：website | Member、個人展示、文章、研究、論文、專案、自訂頁、預約與通知 | 登入及中央帳號狀態來自 A；公開內容獨立提供 |

兩個 repo 各自建置、部署、資料庫、備份與版本；可用同一 PostgreSQL 叢集的不同 database／帳號，但不能跨庫查表、共享 Prisma schema 或共用資料庫管理憑證。共用 UI 規則、skills 與 MCP 屬開發設定，來源在 A 的 `devtools/`，不造成正式服務的程式碼依賴。

```mermaid
flowchart LR
  Person[使用者] --> Portal[A 應用入口與帳號管理]
  Portal --> Auth[A 自製身份服務]
  Website[B 實驗室網站] -->|OIDC 登入與續期| Auth
  Other[其他應用] -->|OIDC 或 SAML| Auth
  Proxy[實驗室 Traefik] --> Gate[本地前置驗證元件]
  Gate -->|登入、金鑰、撤銷同步| Auth
  Portal --> Jobs[A 整合與設定同步工作]
  Jobs --> GH[GitHub API]
  Jobs --> CF[Cloudflare API]
  Jobs -->|版本化配置| Agent[實驗室設定代理]
  Agent -->|已驗證本機配置| Proxy
  Portal -.可選資料摘要.-> Website
```

身份服務、入口 API 與整合 worker 可在同一 repo 中以有限程序分工；整合 API 卡住不能耗盡登入的執行資源。登入網域、DNS 與必要路由採固定部署基線，不能只靠本平台登入後才能修復的動態設定啟動。

## 2. 使用者入口與頁面

```text
未登入
├── 登入：Passkey、GitHub、Discord、帳號／email code
├── 啟用帳號／驗證通知信箱
└── 復原登入方式

登入後
├── 我的應用：分類、搜尋、收藏、最近使用、快速開啟
├── 收件匣：Cloudflare catch-all、依可存取信箱篩選、閱讀、垃圾桶與整理
├── 我的帳號：基本資料、驗證信箱、第三方綁定
├── 安全：Passkey、TOTP、復原碼、登入裝置與 session
├── 通知：開通、綁定／安全異動、組織邀請狀態
└── 服務狀態（member 以上）：各服務可用率、回應時間、中斷紀錄

管理員
├── 帳號與角色：新增、停用、重設驗證方式、應用角色
├── 應用目錄：分類、書籤、OIDC、SAML、前置驗證、圖示
├── 基礎設施：網域與代理、Tunnel、私有網段、裝置分流
├── 整合：GitHub org、Cloudflare account、S3、通知寄送
├── 同步中心：差異、待執行、結果、衝突、重試
└── 稽核與維運：操作紀錄、憑證到期、備份／恢復狀態
```

使用者首頁以「我要前往哪個工具」為主，分類可為研究、開發、文件、行政，分類由管理員維護。收藏與最近使用在前，完整目錄在後。顯示應用用途及 SSO／外部連結標記；維護中能看原因與替代連結。管理首頁突出失敗同步、待接受邀請、即將到期憑證與需處理異動，不把所有資源排成等權重的入口。

2026-11-28 服務狀態：`/status` 是「實驗室服務」下的獨立頁面，所有有效 member 與管理員可讀（API `/api/v1/status/monitoring[/{id}]`、`/api/v1/status/incidents` 在伺服器端檢查角色；無角色或復原中的 session 為 403）。member 只看到友善服務名稱與公開位址：LAN／VPN 路由、NAS、郵件 Worker 的 URL 為 null，僅以主機名稱命名的路由顯示「未命名服務」；上游錯誤只回固定代碼。叢集（節點、namespace、pod 名稱）與 Portal 元件檢查維持管理員限定。主要數字「回應時間」是 blackbox 的 processing + transfer；每次探測都重新解析 DNS 並建立新 TCP／TLS 連線，總時間另列為切換選項，詳細頁以堆疊條顯示 DNS／連線／TLS／回應／傳輸平均。

2026-10-03 收件匣：Portal `/mailbox` 經 Email Worker 即時 API 使用 NAS Portal PostgreSQL／私有 S3，不做匯入或同步。使用者已核定 NAS 儲存及保留既有 Gmail 副本；個人地址由管理員明確分配，共用地址與 read/manage ACL 明確配置，未知地址進管理員隔離匣。垃圾桶保留 30 天，可還原或確認後手動永久刪除；本人管理個人信箱，共用信箱只有管理者可刪除，影響所有成員。正式 UI 使用生成的 API 型別，合成資料僅留本機預覽。已核定 postal-mime 4.0.2 在 NAS Node 解析，HTML 只投影文字；契約與部署見 [MAILBOX-PLAN.md](MAILBOX-PLAN.md)。第一批真實地址與擁有者仍待提供；不能由 email 或角色推測私有信箱。2026-10-07 使用者核定：共用信箱與隔離匣可依角色授權（可讀／可管理，跟隨目前持有的角色），個人信箱仍只給明確擁有者；管理員在 Portal「信箱管理」新增、改權限與停用信箱（停用後新信進隔離匣、既有信保留），本地實作尚未部署。

## 3. 無密碼帳號與登入

### 3.1 帳號生命週期

- 管理員輸入 username、email、顯示名稱與角色建立帳號，username 唯一，內部用不可變 User ID。狀態為待啟用、啟用、停用；沒有密碼欄位、密碼重設或隱藏的密碼登入備援。
- 啟用流程：收到通知 → 驗證指定 email → 建立 Passkey（建議）→ 可綁定 GitHub／Discord → 進入獲准的應用目錄。驗證碼只能一次使用、有到期、嘗試次數與重寄上限。
- GitHub／Discord 首次登入且未綁定時，不憑 email 相同就合併帳號，也不自動註冊為成員。先完成現有帳號的登入／核准，再證明對第三方帳號的控制權。
- email 更新需要重新驗證新地址，通知舊地址；username、email 或第三方改名不影響 User ID 與網站 Member 關聯。
- 2026-11-28 核定 email 變更（本地實作，尚未部署）：本人在「我的帳號 › Email」通過「確認是你本人」後輸入新地址，驗證碼只寄到新地址、只在發起的 session 有效（10 分鐘、5 次、每分鐘一次、每日上限）；管理員在帳號頁發起時寄確認連結到新地址（24 小時，較新的請求取代舊連結），開啟連結只顯示內容，按下確認（POST）才生效。已被其他帳號使用的地址只回覆「已使用」，不透露是誰。生效時本人變更登出其他所有 session（保留確認的那一個），管理員發起的變更登出該帳號全部 session；應用端（前置驗證推送的 session、OIDC refresh／UserInfo）隨中央 session 一併失效。生效後通知舊地址（遮罩新地址、無連結）、作廢寄往舊地址的登入碼，並要求 NAS 同步讓 DSM 取得新 email；OIDC／SAML／前置驗證於下次發出時使用新地址。

### 3.2 登入方式與驗證強度

| 方式 | 使用體驗 | 規則 |
| --- | --- | --- |
| Passkey | 指紋／臉部／裝置 PIN 或安全金鑰 | WebAuthn 驗證 challenge、RP ID、origin、使用者驗證；可註冊多把與逐一撤銷 |
| Email code | 輸入帳號或 email → 收一次性驗證碼 | 發送至已驗證的指定地址；統一回覆避免枚舉；到期、失敗次數、重寄冷卻與配額 |
| GitHub／Discord | 前往供應商授權後回站 | 只連到已核准綁定；provider 的穩定 ID 為識別；本平台不收第三方密碼 |
| TOTP 2FA | 輸入驗證器產生的代碼 | 作為額外驗證；僅「帳號＋TOTP」是一個持有因素，不宣稱兩因素 |
| 復原碼 | 使用預先保存的一次性代碼 | 限定復原流程、強限流；雜湊儲存、一次用完即失效 |

- 一般使用者可用上述無密碼入口；已啟用的 MFA 規則須覆蓋 email 與社群登入，不能換個登入按鈕就繞過。Email code 不能同時作第一與第二個因素。
- 已確認：管理介面的讀寫以有效 session 與伺服器端角色授權為準，不額外要求近期 Passkey；Passkey 仍是可選的登入方式。這降低管理員對受入侵 email session 的抵抗力，不可宣稱具備強制 MFA。角色調整、停權、憑證與基礎設施變更仍須保留權限檢查、明確確認、版本／衝突檢查及稽核。登入時仍記錄實際驗證方式／時間，不假設 GitHub／Discord 回傳已通過 MFA。
- 使用 OIDC／WebAuthn 等函式庫的伺服器驗證；關閉瀏覽器 UI 不代表第二因素完成，尚未完成驗證的 session 不能拿到應用 token。
- RP ID 建議限定登入網域，例如待核定的 `login.hsulab.net`；Passkey 在中央登入完成即可供各應用 SSO，無須擴到所有子網域。

### 3.3 帳號自助與管理員復原

- 個人頁可綁定／解除 GitHub、Discord，管理多把 Passkey、TOTP 與復原碼，查看登入裝置並撤銷單一或全部 session。
- 綁定／解除與更改 email 需要近期重新驗證；解除最後一種可用登入方式前必須有已驗證的復原管道。第三方 identity 不能同時綁多個帳號。
- 2026-10-06 本地實作（尚未部署）：近期驗證窗口維持 5 分鐘、中央 session 維持 30 天。需要近期驗證的操作回傳 `403 recent_login_required` 時，介面就地要求重新驗證：本帳號的 Passkey、寄到本帳號 email 的驗證碼、驗證器代碼或復原碼，任一種即可（2026-11-26 核定，2026-12-03 使用者再確認「一種就夠」，安全審查 B4 依此結案）。操作本身就是本帳號 Passkey 的驗證時（例如設定 NAS 密碼時加密保存的 Passkey、重設簽名鏈的 Passkey 簽署），那一次 Passkey 即算重新驗證，不另外先要求一次。成功只更新目前 session 的驗證時間並留稽核，不建立新 session、不延長期限、不切換帳號；確認仍是同一帳號後原操作只重試一次，取消或失敗則不執行。GitHub／Discord 暫不作為重新驗證方式。
- 2026-12-03 使用者核定的簽署體驗（HsuLab Connect PROTOCOL.md §12.3）：用 Passkey 登入時，同一次 Passkey 也授權「這個瀏覽器」在整個登入期間（到登出、撤銷或 30 天）為 Connect 簽署，不再另外要求 Passkey；每次簽署都推播通知本人，並列在「簽名裝置 › 瀏覽器」可逐一移除。授予 SSH 或管理權限只在登入後 10 分鐘內可直接簽署，之後再用一次 Passkey 或在另一台裝置核准。沒有 Passkey 的裝置一律可「用其他裝置核准」（推播到本人其他登入中的裝置與 `hsulab approve`）。第一次綁 Passkey 共 2 次提示（建立＋一次簽署）。加入電腦或 Passkey 到簽名鏈永遠需要鏈上的金鑰（Passkey、CLI 或另一台裝置），瀏覽器授權不能簽署鏈上連結。Portal 不擔保任何簽署金鑰：Connect 與機器各自驗證 Passkey 的簽章。CLI 以 `--device` 登入時可推播到本人登入中的 App，以兩位數字比對後核准，iOS App 使用者不需在 Safari 重新登入。
- Passkey 可由本人命名（1–40 字，只供辨識），列表分開呈現名稱、依註冊時回報的 AAGUID 辨識的來源（無法辨識即標示未知）、建立與上次使用時間、同步／備份狀態。AAGUID 在 `attestation: none` 下為自我宣告，只作顯示，不作授權依據；既有憑證保持可用、來源顯示為未知。
- 「登入裝置」列出仍有效（未到期、未撤銷）的中央 session，不是受信任裝置清單；與 Passkey（登入方式）及近期驗證分開呈現。
- 管理員可停用帳號、解除指定綁定、撤銷 Passkey、重設 TOTP、要求重新註冊與撤銷全部 session。操作有原因、影響摘要與稽核；管理員只能重設，不能讀取他人的驗證秘密。
- 重設將帳號置入需要重新註冊驗證方式的狀態，撤銷舊 session／refresh token，向已驗證通知地址告知。清除 MFA 後不能默默恢復完整管理權。
- 保留至少一個可復原的管理帳號；最後一位管理員的移除／降權要阻止。身份服務完全故障的復原需有獨立於本網站的主機管理與備份程序。
- 2026-12-08 使用者核定刪除成員（本地實作，尚未部署）：成員 › 刪除成員由管理員執行，需近期 Passkey 驗證（`403 recent_login_required`），不能刪除自己（`409 cannot_delete_self`），其餘情況一律可刪。先以 `GET /api/v1/admin/users/{id}/deletion` 預覽，`POST …/delete` 在單一交易內刪除：登入、Passkey、MFA、連結的登入方式（GitHub 同步隨之移除 Portal 邀請的組織成員資格）、API 與存取權杖、自動化金鑰、角色、通知與推播裝置、裝置核准一併刪除；閘道與 HsuLab Connect 目錄觸發器撤銷其存取。他負責的應用與路由（含 MEMBER 區網址，namespace 固定）改由管理員角色負責；個人信箱改為由管理員角色管理的共用信箱，信件保留；Connect 回報為他所有的機器在 Portal 清除擁有者（只有管理員能附加路由）。他的 Portal 管理 NAS 帳號經 `NasDeletion` 背景工作刪除：家目錄先移到 `NAS_DELETED_HOMES_FOLDER`（僅管理員可讀的資料夾）保留 30 天後清除，只刪 `assertOwnership` 證明為 Portal 建立的帳號，失敗重試並通知管理員（見 `docs/NAS-DSM.md`）。稽核紀錄、他發布的公告（不再顯示作者）與實驗室網站資料保留。停用帳號維持原行為，不刪 NAS 帳號。

## 4. 角色與應用目錄

2026-11-08 approved account lifecycle (local implementation, not deployed): members and administrators may change usernames with recent identity verification and optimistic conflict checks; immutable IDs and bindings remain stable. NAS access is chosen when creating/editing Portal accounts: none by default, MEMBER or ADMIN. Selected access is reconciled automatically after verified account activation, without separate manual provisioning. The readable NAS username prefix follows Portal changes while its suffix and UID are retained; full UUID/origin/UID verification remains mandatory. Removing access disables the managed NAS account and retains its files. Production activation remains gated on folder-permission and isolated rename acceptance. See [DSM integration](docs/NAS-DSM.md).

- 平台預設 `member`、`admin`，可新增少量具名角色。角色對應應用可見／可進入、infra 可管理範圍及應用角色；不建立複雜條件語言。
- `website:member`、`website:editor`、`website:admin` 等應用角色由中央指派，網站實作具體功能與物件權限。學術身分（教授／學生／校友）屬網站 Member，不等於管理權。
- 應用的「目錄顯示」、「允許登入」和「應用內角色」分開。某應用不放在首頁仍可允許已授權者直達。
- 書籤類別只控制顯示；使用者知道網址後是否能存取，由目的網站決定。管理頁要明示此效果。
- 應用欄位：名稱、說明、類型、分類、網址、圖示、排序、目錄可見角色、存取角色、維護狀態及負責人。支援草稿、啟用、停用與預覽成員所見。
- SSO 應用依 OIDC／SAML／代理類型顯示所需欄位，不將三種協定塞進同一張長表單。建立後提供接入資訊、測試登入與測試結果。

- 圖示採 2026-10-02 已核定的 `@aws-sdk/client-s3` 3.1141.0／`sharp` 0.35.5；僅接受靜態 PNG／JPEG／WebP，拒絕 SVG 與動畫。伺服器限制 2 MiB／1600 萬像素，保持比例與安全邊距、移除中繼資料，重編碼為 128×128 WebP，再存 NAS 私有 S3；僅應用可見成員與管理員可經 API 讀取。S3 endpoint、bucket 與憑證另由部署設定提供。

2026-11-27 使用者核定：應用路由與服務自己用來登入的 OIDC／SAML 應用合併為一個項目（`AppRoute.ssoApplicationId`）。應用目錄與我的應用只顯示路由那一項（類型「路由 · 單一登入」），被連結的應用不單獨列出、保留自己的 client、憑證與登入角色；項目頁可附加既有或新建的單一登入、解除連結；刪除路由預設保留單一登入，可選擇一併刪除（列出影響後按住刪除）。正式資料的 route-grafana↔grafana、route-pve↔proxmox-sso 由 migration 以 slug 冪等連結。

2026-10-02 實作狀態：目錄可見角色 `directoryRoles` 與 SSO 存取角色 `roles` 已分開，管理表單可獨立設定；遷移複製舊可見範圍並保留登入規則。隱藏／僅可見不能代替 SSO 授權，應用內角色仍由各應用處理。收藏／最近使用與維護通知已接實際資料。安全 S3 圖示已實作上傳／替換／移除、版本衝突保護、每人 5／全站 20 次每分鐘限制，以及記錄後上傳、失敗與過期物件的持久化清理；真實本機 DB/API/S3 已通過，migration 已套用本機與專用測試 DB。負責人方案已於 2026-11-27 核定：具 member 角色者可在「實驗室服務」建立並管理自己擁有的應用（含 OIDC／SAML、圖示、存取角色）與應用路由，也可自行發布內部與外部（*.apps）路由；只能看見與管理自己擁有的應用，管理員可看全部並以「只看我的」篩選；內建應用（網站、NAS、Portal、部署設定的 client）僅管理員可管理；一次發布會套用全部路由，有他人待發布變更時成員不可發布；NAS 圖示儲存安裝、migration 與正式上線驗收仍待進行。

2026-11-28 使用者核定 CLI（`ncku-hsulab/hsulab-cli`，指令 `hsulab`，本地實作，尚未部署）：CLI 是內建的公開 native OIDC client `hsulab-cli`，瀏覽器模式為 Code + PKCE + 127.0.0.1 回呼，無頭模式為 RFC 8628 裝置碼（`/device` 輸入碼→核准頁）。兩種模式都顯示「核准 HsuLab CLI？」。2026-11-29 修正：核准只留下 10 分鐘內有效的待兌換授權，CLI 以授權碼／裝置碼換到 token 時才建立獨立的中央 session「HsuLab CLI（裝置名稱）」（稽核 `cli.authorize` 也在此時），30 天、可在「登入裝置」撤銷，瀏覽器登出不影響；CLI 已取消時核准不會留下裝置。同一個登入連結只能核准或拒絕一次，再開顯示「這個登入連結已用過」；用過、拒絕或過期的裝置碼各有說明頁。瀏覽器模式核准／拒絕後先顯示 Portal 交接頁再交給 127.0.0.1；在已安裝的 Portal app 中以瀏覽器分頁開啟，結果頁不要求 app 關閉自己，改給「回到單一入口」（從「裝置」頁開始則回到該頁）。refresh token 輪替、重用即撤銷；access token 以 resource indicator 分 Portal／網站 API，各 5 分鐘。`/api/v1` 接受 Bearer，經 `authenticateRequest` 得到與 cookie 相同的身分與角色檢查，權限與網頁完全相同、不另設 scope；近期驗證對 CLI session 同樣是 5 分鐘，`hsulab auth verify`（`max_age=0`）先經「確認是你本人」再核准。`expose` 前以 `/api/v1/admin/app-routes/probe` 請 gateway agent 實測 TCP／HTTP／WebSocket（僅核准網段、限流、稽核）。CI 用的長效憑證另議。

2026-11-29 使用者核定 `hsulab expose` 租約：應用路由可帶 `lease`（建立時決定，之後不能改）。`temporary` 為前景臨時路由，CLI 每 30 秒 `POST /api/v1/admin/app-routes/{id}/heartbeat`（擁有者或管理員）延長至 120 秒後；背景工作每 30 秒刪除過期的臨時路由（稽核 `app_route.lease_expired`）。`service` 為本機背景代理維持的永久路由，心跳只更新「最後回報」，停止回報不會刪除。已刪除的路由對擁有者與管理員回 410 `route_deleted`（`deleted`／`lease_expired`），CLI 收到後停止、不重建；不再有租約回 409 `not_leased`。刪除任何路由（網頁、CLI、刪除路由型應用或租約過期）都立即生效：伺服器只把這些移除套用到最後發布的設定並簽章發布，不連帶發布其他人尚未套用的變更；失敗時背景工作每 30 秒重試，回應以 `removalPending` 表示。應用可用 `GET /api/v1/admin/apps/{id}/deletion` 預覽連帶刪除內容，`POST …/delete` 刪除（擁有者或管理員；刪除從不被拒絕：NAS、Portal 與部署設定的第一方應用在預覽的 `warnings` 列出額外後果，例如部署設定建立的應用重新部署後會再出現，用戶端須多一步確認，CLI 要求輸入 slug）。應用路由列表與詳情以「臨時 · 剩 N 分鐘」「服務 · 最後回報 …」及裝置名稱標示。

2026-11-29 閘道 v2 第一階段（自動套用，本地實作，尚未部署；計畫見 `docs/GATEWAY-ACCESS-V2-PLAN.md` §3）：取消「套用」。每次儲存、復原、刪除與租約到期都在同一個交易內寫入路由、`AppRouteRevision` 並編譯、簽署新的閘道設定版本（advisory lock 序列化多副本）；回應附 receipt（revision、設定版本、存取 generation），`GET /app-routes/sync` 長輪詢 agent 回報，路由頁顯示「已生效／同步中／閘道尚未同步／閘道離線／這個閘道無法提供此路由」及 10 秒「復原」，變更紀錄保留 50 版、180 天並可「還原成這個版本」（只還原之後改過的欄位，重新驗證）。過期 revision 的儲存若欄位不重疊即合併，否則 409 註明欄位與修改者。擴大存取的變更（改為免登入、內網改 WAN、取消角色限制、移除或放寬來源 IP、路徑改免登入、改網址）儲存前確認；改目的服務先由閘道測試連線，失敗只警告。新路由預設 WAN，WAN 未啟用時由 agent 隔離該路由而不拒絕其他設定；他人路由因後來的封鎖而不合規時，編譯略過該路由並在同步狀態標示，不凍結其他變更。`POST /app-routes/publish` 保留為回傳目前版本的 no-op（舊 CLI 相容），`removals.ts` 移除。上線前以 `node apps/api/src/scripts/gateway-pending-check.ts` 確認沒有未發布的草稿（有則 exit 1）。

2026-12-07 使用者核定閘道流程兩項（本地實作，尚未部署）：(1) 指向 HsuLab Connect 機器服務的路由不必等機器確認即可建立：只差機器的簽章政策尚未開放該服務（或 Portal 還不認識這台機器）時，路由照常儲存為「等待機器確認」（API `status: waiting_machine`、`statusReason`），編譯一律排除、沒有流量；`machine.services_changed` 確認後下一次編譯自動生效，服務之後不再公開則回到等待。擁有者檢查（`machine_owner_required`）與其他檢查仍立即拒絕；未知機器由成員建立時記錄 `machineClaimedBy`，Connect 回報的擁有者是該成員才生效。臨時路由沿用心跳停止約 2 分鐘後刪除；永久路由持續等待並顯示狀態。(2) 合併編譯：變更提交時只寫資料與一筆 `GatewayConfigChange`，不在交易內持有全域鎖；提交後取得 `gateway_config` advisory lock 的那一方一次編譯所有已提交的變更並標記版本，回應的 receipt 仍是包含該變更的版本（另附 `change` 序號），30 秒 sweep 補編譯；agent 串流協定不變。

2026-12-04 閘道 v2 第二、三階段（本地實作，尚未部署；計畫 `docs/GATEWAY-ACCESS-V2-PLAN.md` §11、A.7）：路由的存取改為「存取方式（免登入／需要登入）＋可以登入的人（HsuLab 成員：全部或指定角色；外部人員）」，兩種人可同時開啟，路徑規則可限「只限成員／只限外部人員」；舊的單一 `access` 值仍接受並回傳給舊 CLI。免登入路由對已登入者帶身分。閘道在記憶體回答 `/_hsulab/login`（含 `prompt=none`）、`/_hsulab/logout`（同站 POST）、`/_hsulab/me`；存取狀態改格式 2 並以簽章增量（delta）傳送。外部人員：email 6 位數驗證碼＋只在原瀏覽器有效的登入連結（GET 不改任何狀態），寄信回應與結果無關（防列舉）、每 IP／信箱／路由／全站限流；允許／排除規則（拒絕 `*@*` 與單段網域）、訪客名單（新增、邀請信、期限、撤銷＝刻意拒絕、恢復、移除、登出所有裝置）、申請（負責人核准，無負責人時管理員；拒絕後 7 天冷卻）；訪客自選保持登入「只在這次／1／7／30 天」，受應用上限（預設 7 天）與全站 30 天限制；一個訪客 Portal session 可進入所有獲准應用，登出全部結束；訪客開 Portal 只看到自己的頁面；HsuLab 成員的信箱不能當外部人員。訪客 `sub` 為每個應用不同的 HMAC，JWS `kind: external`、無角色。過期的 session、登入流程、申請、到期 30 天的名單與無關聯的人自動清除。服務權杖新增 GATEWAY／DIRECTORY scope、輪替重疊期與路由負責人自建；應用目錄 API `/api/v1/apps/me/*` 依使用者決定列出「目前能開啟的所有人」。訪客頁與信件中英雙語（2026-12-03 核定），管理介面維持繁中。

2026-11-29 使用者核定 API 文件頁：`/api/docs` 以自行提供的 Scalar（固定版本、單一 bundle，執行時不載入其他網域）呈現 `/api/openapi.json`，與規格一樣公開、`noindex`；頁面只有自己的兩支 script，CSP `script-src 'self'`、`connect-src 'self'`、`frame-ancestors 'none'`（Scalar 執行時加入樣式，故 `style-src` 含 `'unsafe-inline'`）。介面為繁體中文並套用 HsuLab 配色，僅供閱讀：不提供「送出請求」、Scalar agent、MCP、遙測或開發者工具。CLI 頁「更多」連到 Portal 與網站的 API 文件。

## 5. 第一版 SSO 協定

自製平台同時具備「向 GitHub／Discord 登入的 client」與「供其他網站登入的 Identity Provider」兩種角色。OIDC 登入、API access token、SSO session、SAML assertion 不能混用。

### OIDC

- 支援 discovery、JWKS、Authorization Code + PKCE、token、UserInfo、token revocation、必要的 introspection 與登出流程；先支援核准註冊的應用，動態公開 client registration 預設關閉。
- 每個 app 獨立 client ID、精確 redirect URI／post-logout URI、允許 scopes、角色與 token 壽命；依公開／機密 client 選擇驗證方式，管理 client secret 輪替。
- subject 穩定，不以 email／username 當識別；若採 pairwise subject，各 client 的識別可能不同，跨系統關聯使用明確契約，不推定 `sub` 全站相同。
- JWT 嚴格驗證簽章、演算法白名單、issuer、audience、exp、nbf 與 token 用途；ID token 不當作 API access token。Signing key 有版本、輪替重疊期及緊急撤銷方式。
- 權限撤銷同步與 refresh token 重用偵測／撤銷按協定函式庫能力設計並測試。平台 cookie 採 host-only、Secure、HttpOnly，不把一顆 `.hsulab.net` cookie 發給所有服務。

### SAML IdP

- 管理每個 SP 的 entity ID、允許的 ACS／SLO URL、metadata、NameID、屬性對照、簽章要求與憑證；生成本平台 IdP metadata。
- 第一版支援 SP-initiated login、HTTP-Redirect AuthnRequest／HTTP-POST Response 與簽署 assertion／response 的相容組合；依 SP 要求啟用 assertion 加密。IdP-initiated 預設關閉，有明確需求再逐 app 啟用。
- 驗證 request 簽章／issuer／destination，限制 ACS 為已登錄值；設定 audience、recipient、InResponseTo、到期與時鐘容忍。request／assertion ID 防重放，XML schema 驗證不能略過，防外部實體與簽章包裝問題。
- 登出包括本地 session、中央 session、OIDC RP logout／back-channel，以及 SP 支援時的 SAML SLO；顯示未支援登出的 app，不能承諾任意第三方 session 都會立即消失。
- 至少以兩個實際 SP 測試登入、角色、錯誤 ACS、過期、重放、憑證輪替及登出，通過才標示可用。

### Traefik 前置驗證與 JWT 元件

- 使用者訪問受保護網站 → Traefik 呼叫本地驗證元件 → 檢查 session／短效 JWT 與 app 角色 → 放行；未登入或需要重新登入的瀏覽器 GET 導回中央登入，完成後返回原頁。
- API 請求回 401／403；已登入但沒有角色回 403。身份服務故障回可理解的暫時不可用狀態，避免無限跳轉；過期的寫入請求不可自動重放。返回 URL 綁定登入交易並檢查允許 host／path。
- 驗證元件依 app audience、角色與撤銷期限本地驗證，不在每次請求查 GitHub／Cloudflare。JWKS 使用可信固定 issuer、快取及限流刷新；未知 kid／過期 token 不可降級放行。
- 外來身份 headers 清除後才注入可信 user ID／roles；來源服務只接受可信代理或自行驗證簽章，封住繞過代理的直連入口。信任 forwarded headers 僅限核准代理。
- 優先用 Traefik 原生 ForwardAuth 連自製元件；如果仍要打包成 in-process middleware plugin，沿用同一驗證契約，先實測所選 Traefik runtime 的密碼學與網路能力。插件與同步代理本階段隸屬 A，未另開第三個 repo。
- 此功能屬身份感知的存取閘道。WAF 的 SQL injection／XSS／惡意流量偵測另外使用適當的邊界防護，JWT 驗證本身不等於完整 WAF。

## 6. Provider synchronization

Approved direction on 2026-10-08: Portal manages GitHub membership using existing owner-verified GitHub bindings. Cloudflare remains a resource inventory.

### Portal to GitHub

- Active, email-verified Portal accounts with a GitHub binding are invited to ncku-hsulab as ordinary members. Resolve the verified provider user ID to the current GitHub login before every write; never match by email or cached username.
- Portal administrators (role key `admin`) join the existing `administrator` Team as members. Other users do not join a Team. Never grant organization Owner or Team maintainer rights.
- Invitations require the owner's acceptance. No Portal account is automatically created or activated from the external roster.
- A durable grant ledger records only Portal-created organization invitations and Team grants. Disablement, unlinking and role changes remove only these managed grants, preserving pre-existing members and Team memberships.
- Unknown addition results require administrator review; do not silently adopt externally created access. Provider failures preserve the last complete observation. Manual promotions to Owner/maintainer are protected and reported for review.
- Use a dedicated organization GitHub App with Members write and no repository contents permissions. App credentials are separate from GitHub/Discord sign-in secrets; short-lived installation tokens are renewed automatically.

### Cloudflare resource inventory

- Read zones, Tunnel and Worker metadata within the approved HSU Lab account. Keep identifiers, names and observed status only.
- Do not change Cloudflare users, Access policies, DNS, Tunnel configuration, Worker code or secrets through inventory.
- Use a dedicated account/zone-scoped read-only token with no expiry, as approved by the operator; never reuse a Global API key or deployment token.

### Execution

- Reuse PostgreSQL jobs, provider budgets, bounded retries, leases, same-origin admin refresh and complete observations. Login and page rendering never call provider management APIs.
- The approved production cadence is 15 minutes. Configuration remains disabled/manual-only by default; explicitly set deployment credentials, membership mode and cadence.
- Generated OpenAPI contracts define the local overview and progress. See [provider synchronization](docs/PROVIDER-INVENTORY.md).

## 7. Cloudflare Tunnel／VPN 管理

`cloudflared` 是實驗室內的連線程式，控制服務使用 Cloudflare API。第一版依現有資源讀取後再納管，不自動改建既有隧道。

- 顯示 account、Tunnel、connector 健康狀態、virtual network、CIDR routes 與裝置 profile；私人 hostname 如需使用，另配置正確 DNS／resolver 路徑。
- 新增網段流程：填名稱與 CIDR → 選 Tunnel／VNet → 選適用 device profile 與存取角色 → 預覽目前與期望差異 → 執行 → 顯示設定核對與連線測試結果。
- 檢查合法 IPv4／IPv6 CIDR、包含／重疊、預設路由、既有優先權與實驗室本地可達性。不同 VNet 的重疊網段可能合法，不能全域禁止重疊。
- route、WARP Split Tunnel 與 Access／Gateway 授權需一起檢查；Include／Exclude 是整個 profile 的模式，不能逐筆混用。修改清單採讀取現況、合併平台管理項目、檢查外部異動，保留其他設定。
- 為 VPN 使用情境優先評估 scoped Include profile，但先遵守既有 profile；切換整體模式會影響所有目的地，必須顯示影響與回復設定。
- 寫 API 成功、connector 健康與終端實際可連線分開顯示；由測試 WARP 用戶端驗證 DNS、路由、權限與實際 origin 連線，不能只看 Cloudflare 成功訊息就判定可用。

## 8. 動態網域與反向代理

新增畫面示意：`[ notebook ] [ apps.hsulab.net ▾ ]`，完整預覽 `notebook.apps.hsulab.net`。下拉也可選 `hsulab.net`；候選來自已核准且已驗證控制權的 suffix 清單，suffix 對應實際 zone，不假定每個 suffix 都是獨立 Cloudflare zone。

2026-12-08 使用者核定自訂網域（本地實作，尚未部署）：每個自架服務都能在 **網址 › 自訂網域** 填任何網域，取代 `APP_ROUTE_CUSTOM_HOSTS` 允許清單。能改路由網址的人就能設定；`hsulab.net`（`APP_ROUTE_LAB_DOMAINS`）底下的名稱只有管理員能設定或變更。伺服器驗證小寫 FQDN、非 IP、不是 suffix 或其底下的名稱、不是平台自己的網址、全站唯一，且限 WAN 入口；生效前以公開 DNS（DoH：Cloudflare、Google）確認只有一筆 A 記錄指向公開位址（`GATEWAY_WAN_ADDRESS`）、沒有 AAAA，否則回報目前指向哪裡並提供「重新檢查」。憑證：`hsulab.net` 底下照舊 DNS-01，其他網域用 HTTP-01 resolver（`letsencrypt-http`，WAN :80）。細節見 `deploy/k8s/README.md`「Custom domains」。

- 表單：名稱、域名前綴、suffix、目的服務 scheme／host／port、必要 path、HTTPS 策略、SSO 應用／角色、是否公開、是否顯示於應用入口、健康檢查與維護狀態。
- 允許的 upstream 依管理員已核准的可轉送網段與目的服務管理，網段支援公網及私網 IPv4／IPv6；阻擋 metadata、管理 socket、未授權網段與任意公開轉送。檢查重導向／DNS 重綁風險，不將此功能做成 open proxy。
- 驗證完整 hostname 唯一、保留登入／管理網域、合法 label、DNS 記錄衝突與憑證覆蓋。沒有顯式授權不能覆蓋已存在記錄；以 provider resource ID 管理。
- 顯示路徑：使用者 → DNS／Cloudflare（如有代理／Tunnel）→ Traefik → origin，並區分入口憑證與 origin 憑證。`*.hsulab.net` 不覆蓋 `notebook.apps.hsulab.net`；Cloudflare full setup 的 Universal SSL 一般只涵蓋 apex 與第一層，巢狀子網域另核對 Total TLS／其他適用憑證方案。
- 保存草稿 → 預覽 DNS、TLS、路由與權限 diff → 發布版本 → 本地代理驗證 schema／簽章／版本 → 原子替換本機動態檔 → Traefik 載入 → 健康檢查 → 標示生效。整合測試須確認該版本 Traefik 的檔案監看行為。
- 先備妥受保護路由與憑證再發布對外入口，避免短暫裸露 origin；部分成功分項呈現，不聲稱多個供應商 API 可共同交易。補償／回復只處理本次擁有的修改，偵測新外部異動就停止覆蓋。
- 保留上一個已驗證配置於本地磁碟，管理平台故障或代理重啟仍能載入；新設定錯誤時拒絕替換。可透過 Traefik File Provider 載入，管理頁不能把 Traefik dashboard API 當一般路由寫入 API。
- 設定代理使用專用服務身份、可輪替憑證與最小權限，支援有界限的長連線／輪詢與重連補同步；不給前端 Docker socket 或主機 shell。
- 2026-10-07 使用者核定並本地實作（尚未部署）：`*.apps.hsulab.net` 以 DNS-only A 記錄指向校園公網 IP，不經 Tunnel；Traefik 以 Cloudflare DNS-01 取得 Let's Encrypt 萬用憑證。目的地僅限管理員核准的私有網段內 IP（不接受主機名稱；本機、叢集、metadata 與營運者封鎖位址一律拒絕）。每條路由有啟用開關、入口顯示開關、存取模式（公開／任何帳號 SSO／指定角色 SSO）與來源 IP 白名單。發布為 Ed25519 簽章版本，由 gateway agent 拉取、重新驗證、拒絕舊版或竄改版本並原子替換；Portal 故障時沿用本機最後驗證版本。原「路由草稿」介面已由「應用路由」取代，舊草稿 API 與資料表暫留待移除。

- 2026-11-09 使用者修正：已登錄的「可轉送網段」不限內部，接受公網／私網 IPv4／IPv6 CIDR，取代上述僅限私有網段的限制。預設核准清單模式仍只准許清單內目的 IP；CIDR 必須是合法網段位址，不接受帶主機位元。任何網段核准都不能繞過 metadata、loopback、控制端點、自身與營運者封鎖；新增網段不會自動建立或發布路由。此變更不啟用 runtime any-mode、憑證或對外 DNS。

- 2026-11-09 confirmed application ingress: each route selects `INTERNAL` (LAN/VPN) or `WAN` (direct public IPv4). Cloudflare Tunnel is excluded for these application routes. Both retain `<label>.apps.hsulab.net`; ingress exposure is independent of authentication, directory visibility and upstream networks. Existing routes default to INTERNAL. Signed configuration binds every router, including path rules, maintenance and authentication callbacks, to its selected entrypoint only. WAN drafts may be saved, but publication and agent rendering must fail closed until the operator enables the dedicated WAN ingress. The planned lab WAN address is `140.116.167.101`; campus inbound availability is pending. DNS and firewall/NAT changes remain an explicit infrastructure operation, not an implication of saving a route.


## 9. 外部 API 同步與即時狀態

平台持有「期望設定」、外部「最近觀察值」與「最後套用值」，記錄 resource ID、版本／hash、來源與更新時間。對外部 API 寫入只由背景工作執行；前端讀平台的快照與工作狀態。

| 觸發來源 | 處理方式 | 使用者看到什麼 |
| --- | --- | --- |
| 開啟管理頁 | 先讀本地快照；過期時合併成一個刷新工作 | 立即顯示、附上次確認時間／正在更新 |
| 管理員新增或修改 | 交易保存期望值與工作 → 比對 → 最小變更 → 定點讀回 | 排隊、套用中、待核對、生效／部分失敗 |
| GitHub webhook 等支援的事件 | 驗簽、去重，標記相關物件需核對 | 狀態更新推送到已開啟頁面 |
| 外部 dashboard 的變更 | 有事件則處理；無事件以排程核對發現 | 顯示外部異動 diff／衝突 |
| 按「立即更新」 | 單一物件或清單範圍的強制刷新，合併同時請求並冷卻 | 真正重新確認時間；限流時顯示重試時間 |
| 供應商異常／429 | 遵守 Retry-After，退避加隨機延遲、限制重試 | 保留已知資料並明示過期／待重試 |

- 同一 provider／account／resource 同時間只有一個核對工作，鎖有期限；新變更到來以版本比較保留較新的期望值，不能因去重丟掉更新。
- 有 webhook 就優先使用；不假設 Cloudflare 每一種 DNS／route／member 設定都有可即時觸發的 webhook。沒有事件的範圍以有限排程、手動更新與寫後核對補足。
- 支援端點的 ETag／Last-Modified 才用 conditional GET；GitHub 正確授權的 304 可節省 primary quota，仍要遵守 secondary limit。不能假設所有 Cloudflare 端點都支援條件式讀寫。
- 控制每個 provider／account 的全域預算、並行、分頁與批次大小，保留前台操作預算。初始建議：活躍 infra 清單 2–5 分鐘核對、低頻參考資料 30–60 分鐘、每日完整對帳；按實際 quota 與資源量調整，這些不是供應商承諾。
- 平台自己的寫入即刻排程定點核對，正常供應商狀態下以 5–15 秒內在介面呈現結果為初始目標；超時繼續顯示待核對。外部手動變更的最新程度取決於事件或核對間隔，不能宣稱零延遲。
- SSE 將本地工作進度／狀態變動送到已授權的 UI；重連用事件 cursor 補齊或重取快照。瀏覽器即時更新不代表重新打外部 API。
- `desired`、`observed`、`last-applied` 做欄位級 diff，忽略無關排序等非語意差異。平台未管理的欄位保留；雙方同時改同欄位時標示衝突，讓管理員採用外部值或明確重套，不用同步迴圈互相覆蓋。
- timeout 不能推定寫入失敗；重試前核對資源／邀請是否已建立。Provider 有 idempotency key 才使用；沒有則依 resource identity 與核對防重複。永久權限錯誤停止熱重試，要求處理權限。

## 10. 跨系統契約與故障行為

- 中央身份事件至少包含 event ID、不可變 subject 對應、事件類型、物件版本與發生時間。支援驗證來源、防重放、重送去重與 cursor 補拉；重複／亂序事件不能恢復已停用帳號。
- B 只保存必要的身份／角色快照與 Member 關聯。個人公開自介、論文作者、部落格與行事曆由 B 維護；A 不複製研究正文或私人行程。
- A 可透過 B 版本化 API 讀公開近期成果，或經明確 user delegation 取得本人摘要。服務之間用特定 audience／scopes 的服務身份或委派 token，不能轉送一顆無限制的管理員 JWT。
- 所有可選跨系統區塊有 timeout、快取與降級呈現；B 摘要 API 故障不阻擋 A 應用清單，A 入口頁故障不阻擋 B 公開網站。超連結帶允許的返回位置，不攜帶 access token。

| 故障 | 預期行為 |
| --- | --- |
| B 故障 | A 登入、應用入口與 infra 照常，B 區塊顯示暫時不可用 |
| A 入口／整合 worker 故障，身份服務正常 | 既有應用直接網址與登入可用，暫停新的 infra 套用 |
| GitHub／Cloudflare API 故障 | Passkey／email 登入及既有網站可用，整合顯示過期／待重試；既有代理用本機配置 |
| 中央身份服務故障 | 新登入／續期不可用；公開網站照常；既有 session 僅在下述有效期限內使用 |
| 身份事件失聯 | 短效授權到期後拒絕受保護操作，不無限延長舊角色 |
| 本地驗證元件故障 | 受保護服務拒絕通過，公開服務依已核准路由運作 |
| Traefik 主機／網路故障 | 仍可能使其後方服務中斷；需額外主機／入口冗餘才解決，保存配置不等於高可用 |

建議初始期限：中央停權即撤銷中央 session／續期；已連線的自有應用在 60 秒內收到撤銷或停止授權。一般存取授權／JWT 最長 5 分鐘，最後可用期限取 session、JWT 與授權租約的最早到期；管理操作使用有效 session，於伺服器端重新核對目前角色，不加近期 Passkey step-up。事件失聯／中央故障時不超期放行。這是明確的安全與可用性取捨，須測試並可調整，不能同時承諾完全離線與即時撤銷。

SAML／第三方 OIDC 應用可能建立自己的較長 session；需逐 app 核對 SLO／back-channel／停用 API／前置驗證。未支援的 app 必須顯示實際撤銷上限，不能沿用自有 app 的 60 秒目標宣稱全球登出成功。

## 11. 自製實作的技術方向

| 部分 | 優先候選 | 必要驗證 |
| --- | --- | --- |
| 入口／管理介面 | TanStack Start + React + TypeScript | 與 website 共用 UI 原則；實際版本與 SSR／部署相容性 |
| 身份與管理後端 | Node.js + TypeScript；Bun 管理依賴，前端獨立部署單元 | 自製 domain／session／角色服務；身份流程與 infra worker 資源隔離，不用成品 IdP；Bun runtime 尚未驗證 |
| OIDC provider | `oidc-provider` 為待核定候選 | 自行實作無密碼登入、持久儲存、角色／claims／logout；套件認證不代表本平台通過互通或安全驗收 |
| SAML IdP | `samlify` 為待核定候選 | 須使用修補安全公告的版本，驗證 XML schema、簽章、加密、重放與兩個實際 SP；不可直接當正式依賴承諾 |
| WebAuthn | TypeScript 協定庫待評估 | challenge 一次性消耗、origin／RP、UV、註冊／復原與多裝置情境 |
| JWT／JWK | OIDC 協定庫及受維護的 TypeScript 加密函式庫 | 用途、演算法、audience、輪替、未知 kid 與撤銷行為 |
| 持久化 | PostgreSQL + Prisma Client／Migrate | Prisma schema 產生型別安全的 client；唯一鍵、交易、protocol 儲存模型與期限清理仍須驗證 |
| 背景同步 | 起步用 PostgreSQL 工作表／outbox + 有界 worker | 原子領取、逾時重領、去重與 rate budget；有吞吐證據再加專用 broker |
| 圖示與檔案 | 伺服器圖像重編碼 + 既有 S3 | 資源限制、安全格式、object key 與過期清理 |
| 開發工具 | Oxlint + Oxfmt + TypeScript | 不加入 ESLint；依各 repo lockfile 與 mise 維持可重現性 |

Node.js 身份服務與 dashboard 不共用 server function 或資料庫直連；入口以版本化 API 契約傳遞必要資料，身份核心是帳號／session／角色的唯一寫入方。前端框架可沿用 TanStack Start 候選，但不得讓 Start 的伺服器層變成第二個身份後端。API 須從單一契約產生前端型別與可供另一 repo 使用的 OpenAPI 文件；契約採 TypeScript／Zod 優先或 OpenAPI 規格優先，待使用者確認。同源 `/api/v1` 反向代理是優先方案，正式部署拓撲仍待核定。Cloudflare API 管理不要求本平台部署在 Cloudflare。

資料庫以 Prisma schema 與版本化 migration 為來源，由 Prisma 產生 TypeScript client；特殊 SQL 需要時才評估 Prisma TypedSQL，避免再維護第二套通用查詢框架。API DTO 不直接從 Prisma 資料列公開生成，以免將秘密欄位帶到前端。產生型別只檢查程式契約，不替代伺服器端輸入驗證、session／CSRF、物件授權、交易與資料庫約束。首批資料表、套件版本與 generator 流程待核定；未核定 schema 前，不建立示範用正式資料表。

2026-09-26 本機相容性試驗：Bun 1.3.14 安裝 Prisma 7.10.0／TypeScript 5.9.3；`prisma generate`、嚴格型別檢查、兩筆 migration、本機 PostgreSQL／Mailpit 與身份 API 已驗證。Email code 登入及應用目錄 API 已做本機流程測試；這仍不是正式資料模型、協定互通或部署驗收。

最少領域資料：User、ExternalIdentity、PasskeyCredential、MfaEnrollment、Session、Role／UserRole、Application／ApplicationRole、OIDC client／grant／token records、SAML SP／request records、ProviderConnection、ExternalMembership、DomainSuffix、ProxyRoute、NetworkRoute、ObservedResource、SyncJob／Outbox、AuditEvent。實際 schema 依協定庫 adapter 與需求收斂，不先建所有可能擴充的空表。

## 12. 安全、維運與驗收

- 依 OWASP ASVS 適用 L2 控制建立證據，身份 provider、帳號復原及管理面另做威脅分析與必要的高強度控制。上線前完成獨立安全檢查；沒有實測不標示通過。
- 伺服器每次驗證 session、角色、app audience、資料物件與允許欄位；輸入大小、XML 深度、重寄、登入嘗試、匯出、上傳和 provider 用量各有上限。Cookie 寫入防 CSRF；不可信的 SAML XML／URL 不進入任意網路抓取。
- 私鑰、TOTP seed、provider refresh token／client secret 加密保存，金鑰與密文備份分離；session／OTP／復原碼等按用途保存不可逆值，OTP 低熵需有 server secret 保護與嘗試上限。瀏覽器與稽核不含秘密。
- 重要操作記錄操作者、目標、版本、變更摘要、來源與結果，具存取控制及保留期限。稽核失敗、寄信失敗與 provider 失敗不可默默標成成功。
- 寄信有 outbox、重試與退信狀態；寄信服務被接受不等於收件匣送達。驗證碼／安全通知與低優先整合通知分配獨立預算，避免邀請轟炸影響登入。
- 備份身份資料、signing key、SAML 憑證、配置版本與 S3 metadata，實測恢復；明確部署的 RPO／RTO、時鐘同步與到期告警。登入服務、DB、Traefik 的真正高可用需另外驗證多節點與故障切換。

必須能重現的驗收：

1. 管理員新增帳號 → email 啟用 → Passkey → 綁 GitHub／Discord → 三種 SSO 接入成功；無密碼備援端點。
2. 不同 email／provider identity 不能錯誤合併；解除最後方式、遺失金鑰、管理員重設與最後管理員保護符合規則。
3. MFA 未完成不能換社群／email 路徑繞過；過期 challenge、重放 OTP／SAML request、錯 issuer／audience／redirect 均拒絕。
4. OIDC 與 SAML 各接真實 client／SP；登入、登出、角色變更、client 停用、憑證輪替都有證據。
5. 前置驗證處理 browser redirect、API 401、無權限 403、provider 故障、未知 kid、寫入過期與 header 偽造；沒有 redirect loop 或 origin bypass。
6. Provider inventory deduplicates concurrent refreshes, respects pagination/rate limits and retains complete snapshots on failure. Roster refresh does not mutate accounts, identities, roles or external memberships; activation and provider linking require the normal owner verification flow.
7. 大量使用者同時開管理頁、webhook 重送與按刷新，只產生有界 provider 請求；429、timeout 後重試、外部同欄位修改均不覆蓋或建立重複資源。
8. 新增巢狀網域時同時核對 DNS、TLS、代理與 SSO；新配置損壞或 A 離線時本地代理仍保留有效配置。
9. CIDR route／profile／存取政策核對後，使用實際 WARP client 驗證；其他既有網段不被清單更新覆蓋。
10. 關閉 A 的非身份 worker、B、供應商 API、身份服務與 gateway 分別測試故障表；確認撤銷上限、恢復補同步與私人資料不外洩。

### 12.1 待使用者決定（2026-11-28 資安審查）

審查紀錄與已處理項目見 `docs/security-review-2026-11-28/`（`README.md` 總結、`LOCAL-FINDINGS.md` 正式環境證據、`DB-ROLES.md` 已執行的 DB 降權）。以下尚未決定，不自行實作：

1. 發佈簽章：人持有、不放 GitHub 的金鑰簽 release，Flux 與 receiver 只接受該金鑰；或升級 GitHub 方案啟用 tag 保護與 environment reviewers。
2. 拆分 `portal-runtime`：NAS、GitHub App、Cloudflare 由獨立 worker 持有；簽章金鑰獨立保存；NAS 改用非管理員的專用 DSM 帳號。
3. Pod 加固（RO rootfs、non-root、seccomp、drop ALL）與 release receiver 降權、systemd hardening。DB 非 superuser 角色已於 2026-11-28 完成。
4. 管理員保護（Portal 內實作，不用 Cloudflare Access）：管理員只能用 passkey；授予／撤除 admin、重設 MFA、改他人信箱時當下重新驗證；縮短管理員 session。
5. 已啟用 TOTP 的帳號是否仍允許只用 email 碼重驗；成員自建 OIDC 應用是否顯示同意頁；PAT 是否設上限期限。
6. Web：Portal 登出或換信箱時是否停止通知；帳號重新啟用後是否自動恢復；已撤銷成員是否從預約名單隱藏。
7. 是否新增服務專用的帳號狀態 API，取代 Web 目前借用管理員 token 的目錄同步。
8. GitHub 組織：擁有者帳號開啟 2FA 後強制全組織 2FA；`hsulab-infra` main 等同 cluster-admin，需分支保護（可能需升級方案）。

其他尚未完成（2026-11-27 工作規劃移入）：
- NAS 密碼加密副本目前只綁設定或查看時的那把 Passkey；讓另一把 Passkey 也能查看尚未實作。
- 其餘頁面的整體簡化：先出設計稿、使用者確認後再改。

## 13. 交付順序與尚缺部署資訊

第一階段先完成 TypeScript 身份流程與協定互通原型（含 OIDC、SAML、Passkey、email、MFA、前置驗證與撤銷），並驗證所選協定套件在 Node.js 上的行為；先前 Go PoC 不適用於這條路線，不能挪作驗收證據。第二階段完成帳號管理、角色、應用目錄、S3 圖示與 B 的接入。第三階段實作 GitHub／Cloudflare 同步、網域／CIDR 管理與本地配置發布。第四階段完成故障演練、安全驗收與正式部署。以上三種 SSO 都在第一版範圍內，分階段不等於延後刪減。

部署前再決定：登入與入口正式網域、Node.js 服務／資料庫主機與冗餘、S3 endpoint／bucket、郵件供應商、GitHub org／GitHub App、Cloudflare account／plan／zone／Tunnel／VNet／profile、需測試的 SAML SP，以及管理員可核准的 suffix／upstream。現在沒有實際帳號 ID、憑證或既有設定的完整盤點，不把範例值套入正式環境。

## 14. 研究來源

- TypeScript 候選：[oidc-provider](https://github.com/panva/node-oidc-provider)、[samlify](https://github.com/tngan/samlify)、[Prisma Client 產生](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/generating-prisma-client)；SAML 安全公告與套件版本須於採用前重新核對。
- [GitHub org invitation](https://docs.github.com/en/rest/orgs/members#create-an-organization-invitation)、[REST 最佳實務](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)、[webhook events](https://docs.github.com/en/webhooks/webhook-events-and-payloads)。
- [Cloudflare 新增帳號成員 API](https://developers.cloudflare.com/api/resources/accounts/subresources/members/methods/create/)、[帳號邀請與 Enterprise 限制](https://developers.cloudflare.com/fundamentals/manage-members/manage/)、[API rate limits](https://developers.cloudflare.com/fundamentals/api/reference/limits/)。
- [Tunnel routes API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/networks/subresources/routes/methods/create/)、[Split Tunnels](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/configure/route-traffic/split-tunnels/)、[Generic OIDC](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)、[Universal SSL 限制](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)。
- [Traefik ForwardAuth](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/forwardauth/)、[File Provider](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/file/)、[HTTP Provider](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/http/)。

2026-12-29 我的應用以「共用應用」（角色）和「我的應用」（本人）分頁，各自保留原分類。管理主控台維持原分類。存取 → HsuLab 成員 → 限特定成員點選後即儲存固定成員並進入名單，無需另存。既有名單直接開啟。放寬權限仍需確認，儲存以可復原的短暫通知回饋。個人應用保留負責人，共用服務保留設定者。更新路由時使用 accessPolicy.members.rolesOnly=true 與非空 userIds，名單優先於角色，外部登入與目錄顯示分別設定。閘道自 v0.1.149 支援完整及增量名單。

2026-12-29 加入機器的「在機器上」預設為個人模式，明示在該機器登入並授權管理。關閉改用裝置代碼加入，不會新增 CLI 登入，也不會登出原本的帳號。macOS／Linux 與 Windows 分別提供安裝並加入、已安裝兩種一行指令。Linux／macOS 個人模式預設允許 SSH 登入，關閉則只設連出。找不到對應的本機帳號時由使用者選擇。網頁變更同時需要兩份簽署時，分別說明機器權限和 Mesh 規則。個人模式設定 SSH 用戶端後，連線頁只複製實際登入指令，舊版設定說明放在資訊中。跨帳號的 SSH 分享說明應明確指出網頁終端機。

2026-12-29 工作區的 CLI 移至支援。Connect 服務按全部、我的機器、分享給我篩選，網路提供可見規則與網路圖。新增自架服務預設 Connect，直接連線仍可選。個人 SSH 需擁有者機器規則，已知不存在的帳號不能產生登入指令。簽署流程合併同一份設定，保留機器與 Mesh 的獨立驗證。
WAF 僅折疊已載入的重複觀察，攔截逐筆保留。自訂群組可用歷史命中試算強化方案，統計可能新增的攔截及放行。試算不寫入設定，需管理員另行確認儲存與啟用。已略過或未保留的命中不納入預估。

2026-12-29 工作區與管理主控台的操作分開。Connect 的機器、服務、網路及存取請求使用同一欄寬。工作區網路圖只顯示自己的機器和有授權的機器。「我能連的」按機器列出可用服務與適用的分享來源。「設定規則」只導向自己的可管理機器。完整實驗室檢視只放在主控台，依目標機器分組。這是畫面分工，API 與實際授權不變。
工作區「我的應用」保留個人和一般群組的應用，原有分類與排序不變。管理員角色持有的項目由主控台應用目錄管理。若無一般群組應用，初次進入顯示個人分頁。原管理員項目的舊網址提供主控台入口。
三種加入方式皆可選作業系統、切換是否已安裝。從電腦操作時，遠端機器由 SSH 流程自動辨識。批次僅限管理員，管理電腦與目標機器各自設定。只有在機器上執行的個人模式提供本機登入及 SSH 選項。
