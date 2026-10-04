# 發佈前工作與驗收

兩個 repo 的 REQUIREMENTS.md 是完整範圍來源。本清單不取代規格，不因某項 CI 通過而縮減第一版範圍；「建議／候選／可選」仍須依原規格確認。全案尚未達到正式發佈條件。

## 已核定的部署與帳號

- 私有 repo：`ncku-hsulab/hsulab-web`、`ncku-hsulab/hsulab-protal`。
- Bun 套件管理；網站 Bun SSR，Portal 身份服務保留已驗證的 Node runtime。
- 2026-10-04 改為 PVE K8s 主服務／資料、NAS 加密副本；Actions hosted runner 經受限 SSH bridge 發佈，詳見 deploy/k8s/README.md。
- PVE `10.70.1.10`／K3s `10.70.50.1` 主資料；NAS `10.70.0.46` 每小時 DB／每日完整副本；Cloudflare Tunnel → Traefik sidecar → 應用。
- `hsulab.net`、`protal.hsulab.net`；入口信任 socket IP 白名單後才取訪客來源 IP。
- 管理員：徐禕佑 `yiyuhsu@gs.ncku.edu.tw`、張宏宇 `nm6154041@gs.ncku.edu.tw`。兩位均須取得 Portal 與網站的獨立管理角色，仍走真實 email 驗證。
- 2026-10-02 已選 Cloudflare Free Worker；寄件地址 `noreply@hsulab.net`，接受每位收件人逐一完成 Cloudflare destination 驗證。不購買 Workers Paid；未驗證訪客不能直接收到信。既有 Email Routing 保留。

## 2026-10-02 新增收件匣需求與驗證範圍

2026-10-03 已核定 Cloudflare catch-all → Email Worker → NAS 即時 API，沿用 Portal PostgreSQL／私有 S3，保留既有 Gmail 副本，不做同步。個人地址及擁有者由管理員指定，共用 read/manage ACL 明確配置，未知地址進管理員隔離匣。刪除保留 30 天、到期及手動清理共享同一租約／物件刪除流程。第一批地址／擁有者待提供；正式設計見 [MAILBOX-PLAN.md](MAILBOX-PLAN.md)。

已保留 Claude 最新信箱 UI，正常 `/mailbox` 接入登入 session、正式列表／計數／搜尋、已讀／星號／封存、私有附件下載與垃圾桶 API；型別由 OpenAPI 生成。合成資料只供本機 mailbox-preview.html，正式 Vite build 只有 index.html。新增有界 postal-mime 4.0.2（MIT-0）、Worker 簽章驗證與 NAS 權限重查。一個隔離 PostgreSQL／私有 S3 檢查涵蓋 ACL、MIME、CSRF、CAS、30 天期限、附件寫入失敗保留原始信及清理中斷重試；實際 Cloudflare catch-all 投遞仍需另外觀察。

使用者指出重複驗證已耗時八小時：停止擴大及反覆重跑全套測試。後續只執行新增/異動範圍必要的單次檢查，不把未決部署與產品需求轉成無限測試。最後一次本機隔離 Traefik/API 演練已通過：登入、單次 callback、角色/session/帳號撤銷、身份標頭覆寫，以及身份 API 停止時拒絕存取；原生 ForwardAuth 故障回應約 30.8 秒，重啟恢復。合成帳號、無公開 port、PG tmpfs，清理無錯誤。這是 `deploy/nas/check-gateway.mjs` 的本機證據，並非 NAS 路由已上線。

## 2026-10-04 部署現況

2026-10-04 K8s 實際發佈完成：網站 v0.1.4 [37200768288](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37200768288)，Portal v0.1.3 [37200999562](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37200999562)。兩個 hosted deploy job 都取得 NAS 備份回覆、Prisma Job Complete、app／expiry readiness 與公開 health，未重建失敗部署的網站映像。Portal mail job 亦成功發布寄信與收件 Worker；真人投遞與帳號綁定仍未驗收。NAS 的兩把 Actions key 已改只接受 K8s 主機 10.70.50.1/32，原 fixed-command／restrict 保留。

兩庫與停寫 S3 已實際還原到 K8s；全部 public table count 相符，公開網站、Portal、OIDC 已回 200。daily 已存回 NAS、取回解密並核對 dump checksum；hourly 排程首次成功。舊 NAS 應用與 connector 停止、原資料保留。這只完成主機遷移與備份，未完成真人 OAuth、郵件投遞、MFA 復原或 SAML 真實 SP 驗收。後面保留的日期／run 是歷史證據，現行架構以 deploy/k8s/README.md 為準。

## 查證狀態

功能檢查標示各自執行日期；NAS／Tunnel／runner 列已依 2026-10-03 目前狀態更新，歷史測試不等於正式上線。

| 項目 | 證據與狀態 |
| --- | --- |
| 應用收藏／最近使用與角色分離 | 已實作個人 ApplicationPreference、DirectoryApplication 契約、收藏與最近六個入口；ApplicationDirectoryRole 獨立控制可見範圍，原 ApplicationRole 仍控制 OIDC／SAML／gateway 登入。管理表單分組設定，書籤只呈現可見角色；已生成 API 契約。兩個 migrations 已套用本機與專用測試 DB，核對本機原有三筆登入／可見規則完整保留。一次合成 PostgreSQL/API 檢查通過個人隔離、同源／輸入拒絕、可見但未授權拒絕、隱藏仍可直達、登入角色撤銷及舊建立 API 初始相容；受影響契約 9 個檢查、API／dashboard 型別及 scoped lint 通過。桌面／手機以合成 UI 核對獨立提交與鍵盤操作；手機表單無水平溢出，未建立管理 session。NAS 已隨 Portal v0.1.2 套用 migration；負責人仍待確認；圖示實作見下列專項，Phase 5 不標成全部完成 |
| 應用維護通知 | 管理編輯與成員目錄已接通原因／替代入口，nullable maintenance 契約已生成；通知不改變啟用或 SSO 存取。migration 已套用本機與專用測試 DB，既有應用皆無通知。受影響契約 9 個檢查、API／dashboard 型別與 scoped lint 通過；一次隔離 DB/API 檢查涵蓋保存、清除、不相關編輯保留、同源／非管理員拒絕、網址與 DB 約束。桌面／390×844 手機以合成資料核對，鍵盤收藏／替代入口及表單清除可用，無水平溢出。NAS 已隨 Portal v0.1.2 套用 migration；此項不代表整個入口功能或持續可用已驗收 |
| 兩位帳號 | 本機 Portal DB 已建立 `yiyuhsu`、`nm6154041`，角色 `admin` 與 `website:admin`、PENDING、emailVerifiedAt 為 null；正式 NAS 亦已建立相同角色與 PENDING 狀態，沒有略過本人 email 驗證 |
| 示範帳號 | 本機 `local-admin` 已停用，舊 session 已撤銷，網站示範 Member 已隱藏，保留稽核與歷史資料 |
| 網站身份隔離 | 兩位已建立只含姓名的隱藏 Member，依本機 issuer／已查證中央 UUID 明確綁定；應用存取規則只含 website:*；OIDC 真實交易已驗證雙向管理權隔離、降權／停權／撤銷；網站 60 秒快取與每次查綁定的行為已用假時鐘測試。2026-10-02 本機瀏覽器以合成帳號完成 Email→OIDC→網站；撤銷 website:admin 後，Portal 管理頁仍可讀取、網站於快取到期後拒絕登入。兩位真人帳號保持 PENDING；NAS 已建立各自的隱藏 Member 與正式 issuer／subject 綁定，lab-website OIDC 與入口角色已配置；正式真人登入仍待本人完成 |
| 建立管理員命令 | `bootstrap --add-admin` 可明確補建；預設模式的空庫判定、建立與稽核使用同一 Serializable 交易。隔離 PostgreSQL 強制兩個真實 CLI 都讀到空庫後再放行，驗證只有一筆建立與稽核提交、另一筆以序列化衝突拒絕；失敗不自動轉成補建模式。待啟用、角色隔離、唯一鍵、最後管理員與 session 撤銷檢查通過，已納入 CI。2026-10-03 NAS 已完成 Portal 12／網站 26 migrations、兩位管理員 bootstrap、網站隱藏 Member 明確綁定；尚未啟用真人帳號 |
| 自助登入方式變更 | 解除第三方綁定、撤銷／註冊 Passkey、MFA 設定與 OAuth 綁定沿用統一五分鐘近期登入檢查；OAuth 回跳、Passkey 完成端點及註冊交易亦重新核對。最後登入方式以 PostgreSQL 帳號 row lock 保護：沒有已驗證信箱時保留另一把 Passkey 或已配置 OAuth 綁定；不將 TOTP／復原碼或未配置供應商算為備援。真實隔離 DB 已驗證跨帳號、跨類型／同類型併發及稽核失敗回滾，納入 CI；信箱變更與管理員復原仍待完成 |
| 應用圖示 | 2026-10-02 本機真實 DB/API/私有 RustFS 檢查通過：128×128 WebP、比例／透明邊距與中繼資料移除、SVG／動畫／破損／像素／大小拒絕、角色與隱藏／停用隔離、匿名 S3 403、CAS 替換衝突、跨 process 原子配額、上傳失敗保留舊圖示、持久化清理租約與失敗重試。契約與 UI 已接通、專用 migration 已套用本機；CI 使用獨立 S3 service。NAS 分開的 volume／私有網路、私有 bucket 與 DB+S3 備份已安裝，migration 已套用；正式圖示上傳流程尚未由真人驗收 |
| 網站永久轉址 | 文章／新聞／公開自訂頁的已發佈 slug 已保留，301 直接到最新網址；翻譯版本原子更名並增加版本／稽核，歷史 slug 不可被其他內容佔用。下架或公開頁改為內部後，舊網址回 404；詳情與轉址 no-store。單一本機 PostgreSQL／HTTP 檢查涵蓋語言、匯入後更名、保留、發布狀態與回滾；website_dev 已套第 26 個 migration。GitHub CI 另驗證正式 Bun SSR，結果以對應 commit 的 run 為準；NAS 已隨網站 v0.1.1 套用 26 migrations；正式內容更名仍待驗收 |
| MFA 交易 | 管理員重設通知現只寄經驗證地址；專用 DB 檢查未驗證地址不寄、撤銷與稽核仍完成。TOTP／復原碼消耗與 challenge、session、成功稽核同交易；真實隔離 PostgreSQL 已驗證 session 寫入失敗回滾、保留因素供重試，以及併發只成功一次，並加入 CI。管理員重設後受限重新註冊仍缺，不能宣稱復原安全驗收完成 |
| Email 登入失敗處理 | 寄信失敗保留申請紀錄，仍受 60 秒冷卻／每日 10 次上限；明確拒絕／429 使該碼失效，接受結果不明保留原本 10 分鐘期限且不自動重寄。稽核保存 unknown／failure 與安全分類，無驗證碼／provider 錯誤內容；只驗證最新申請，避免新碼消耗後舊碼復活。真實隔離 PostgreSQL 已驗證上述行為、未分類錯誤、session 失敗回滾及並發冷卻，已加入 CI；完整 durable outbox、期限／重試政策與正式投遞仍待完成 |
| 最後管理員 | 真實隔離 PostgreSQL 已驗證 PENDING 更新被契約拒絕、待啟用管理員不算備援、最後有效管理員停用／降權被阻止，以及第二位驗證啟用後的停用／恢復與 session 撤銷稽核；主機端獨立復原仍待 NAS 安裝與演練 |
| SAML 登入交易 | 要求消耗與成功稽核同交易；真實隔離 PostgreSQL 已驗證稽核失敗回滾、不送出 assertion、可重試、簽署回應驗證與併發只成功一次，並加入 CI。協定測試拒絕已簽署的過期／異常時間／未登錄 ACS／錯誤 destination；兩個實際 SP 與 SLO 仍待完成 |
| OIDC 單次使用 | 共用 adapter 已檢查原子更新筆數及消耗時到期，重放／到期／不存在回應 invalid_grant。真實 HTTP 已驗證同一授權碼併發交換只有一筆成功、錯誤 PKCE 不消耗代碼；隔離 PostgreSQL adapter 檢查涵蓋 AuthorizationCode／RefreshToken 的單次消耗、kind 隔離與讀取後到期，均納入 CI。正式設定仍不輪替 refresh token，重用偵測與撤銷政策待確認 |
| OIDC 代理信任 | 協定庫前置 middleware 與 API 共用 socket IP 白名單，未核准 peer 的 forwarded 標頭移除；核准 peer 的合法 CF 訪客 IP 轉為單一 XFF，非法 CF header 不採信任意 XFF。真實 HTTP／Koa 測試 IPv4、IPv6、HTTPS／hostname／IP 偽造拒絕及本機最後一跳通過，納入 CI；正式 Tunnel 流量與應用仍待驗收 |
| NAS 主機權限 | henry753951 免密 sudo 已驗證；Docker 24.0.2／Compose 2.20.1，四個 external DO-NOT-DELETE volumes 與獨立兩組 DB／S3 憑證均已安裝。2026-10-03 已確認 Docker exec 探針逾時後 monitor.go:190 panic；08:32 與 09:09 兩次故障日誌保存，後者來自既有 fastapi-dls。HsuLab NAS Compose 已停用 exec 探針，改用主機 HTTP／SQL／worker 心跳發布閘門；其他服务未擅自修改。09:25 基礎與兩個應用已恢復，新 tunnel healthy／4 connections；持續運作仍受未解決的既有探針影響。runner 與 apfs-reader 保持停止，未刪持久資料。 |
| 出版品 SEO | 已發佈期刊／會議論文在首個 SSR 回應提供 ScholarlyArticle；使用實際年份、作者順序與公開成員連結，只有已驗證的合法 DOI 才輸出識別碼。46 個單元測試、32 個資料庫整合測試、正式建置與 SSR（含草稿、HTML 注入、英文、DB 故障）通過；其他 SEO／分享圖／無障礙／效能仍待完成 |
| 站內預約通知 | 網站已有收件人隔離、未讀數、逐筆 POST 已讀及每頁 20 筆游標翻頁；展開通知可查看最新預約與沿用現有操作。真實 DB＋handlers 驗證跨帳號拒絕、匿名／未綁定／身份故障拒絕、同時間翻頁不漏不重、併發已讀只保留第一次時間、GET 不變更讀取／預約狀態與寄信狀態獨立。網站 33 項整合測試、SSR／CSRF 通過；桌面合成預覽已確認 26→25 未讀、鍵盤 Enter 展開、載入較早 6 筆。2026-10-02 另以真正 Email／OIDC 登入的合成帳號驗證 390×844 手機：21→20 未讀、鍵盤 Enter 展開、20→21 筆分頁、返回／重開與 reduced-motion 模擬可用，沒有水平溢出；DB 確認只改一筆 readAt，EXPIRED 預約／零活動／零 sentAt 不變。此輪專用資料與測試信已清理，截圖及流程記錄在工作區 artifacts/browser-qa-20261002/README.md；正式 NAS／網域、寄信 worker 與改期等仍待完成 |
| 私有通知信箱快照 | 網站在受保護請求的 UserInfo 重查時保存經驗證地址及觀察時間；不以 email 認領 Member，不使用公開聯絡欄位。真實 PostgreSQL＋解綁 handler 驗證錯 issuer／subject 拒絕、舊回應／同時間重放不覆蓋、嚴格布林驗證與地址限制、成員頁／管理 DTO 不外洩、解除／改綁同交易清空、公開版本／更新時間不受同步影響；網站 46 單元／34 整合、build、SSR／CSRF 通過。Portal 真實 OIDC HTTP 驗證目前地址／email_verified claims。快照是觀察時間，沒有請求時不會同步；中央事件版本、离線變更與寄信時效規則仍待完成，不能當成已完成 email 更新／worker |
| 預約期限 worker | 網站新增明確 EXPIRED 狀態；每分鐘最多處理 50 筆，狀態與雙方通知同一 DB 交易。隔離 PostgreSQL 驗證通知唯一鍵失敗回滾、鎖定列略過、接受交易跨期限後拒絕、已確認／婉拒不受影響、批次／六個 worker 不重複、GET 不執行到期工作及逾期無 ICS／活動。正式 Bun bundle 驗證 once、持續程序、SIGTERM、DB 故障與過期／未來心跳拒絕；46 單元／35 整合、build、SSR／CSRF 通過。Docker build 與 NAS Compose 已納入獨立 booking-expiry 服務，只給 DB 連線及私有 DB 網路。Linux/amd64 正式 Dockerfile 映像已實測 migrations、逾期／雙方通知、健康、正常停止與重啟不重複，未開 host port、清理無錯誤；網站 v0.1.1 已完成 NAS migration 與 app／booking-expiry health，NAS_DEPLOY_ENABLED=true；停用 Docker exec 探針後亦讀取 NAS 既有 heartbeat 驗證新鮮度。持續運作與正式寄信仍待驗收 |
| 本機還原演練 | `deploy/nas/check-restore.mjs` 使用獨立容器與合成資料，實際套用 Portal 7／網站 25 個 migrations，完成 custom-format dump/restore、UTF-8 資料、角色／作者／預約通知關聯、已讀／未讀／寄信狀態、私有通知信箱／觀察時間、EXPIRED 狀態／雙方逾期通知及外鍵數量核對；RustFS 停機封存後還原，8 KiB 檔案逐位元一致、重啟仍存在且匿名讀取被拒絕。2026-10-02 全部通過、清理無錯誤；不代表 NAS、runtime secrets、未完成的寄信 outbox worker 或異地備份已驗收 |
| 套件漏洞修補 | 2026-10-02 兩個 lockfile 原各有 3 則公告，均由 Prisma 工具鏈帶入：deepmerge-ts 7.1.5、mysql2 3.15.3。保留 Prisma 7.10.0，以 Bun overrides 固定 deepmerge-ts 8.0.2／mysql2 3.23.1，完整 graph 的 bun audit 已回報零警示；不只查 production 依賴，也不忽略公告。Prisma plain-object 配置未使用 v8 改變的 Map 合併；generate、兩邊 check／build、網站 DB 整合／SSR／正式 Bun server、Portal Email 交易檢查通過。修補後重新演練隔離 DB migrate／還原，Portal 7／網站 25 migrations、通知資料及私有 S3 全部通過，清理無錯誤。原生 audit 已加入 check，CI／release 繼承失敗中止；上游帶入修補版本後可移除 overrides。這不是獨立安全審查或容器／OS 漏洞掃描：[DeepmergeTS 公告](https://github.com/advisories/GHSA-ggr8-5vv4-36mx)、[MySQL2 驗證降級](https://github.com/advisories/GHSA-3f6p-5ww8-9rcr)、[MySQL2 解壓上限](https://github.com/advisories/GHSA-rgwj-5xj2-c3m3) |
| 本機 Traefik／來源 IP | `deploy/nas/check-proxy.mjs` 使用正式 Traefik flags／路由與目前兩邊 IP 處理程式，搭配探針後端；實際 Traefik 3.7.13 驗證五組路由、訪客 IPv4/IPv6、偽造 Tunnel peer 403、非法／缺少 CF header 不採信偽造 XFF、應用直連不採信偽造 IP、edge 無法直連 origin、未知 host 404、服務 502／重啟恢復及 Cookie／Authorization 不入 access log。2026-10-02 通過且清理無錯誤；Cloudflare 真實 Tunnel、NAS、防火牆及實際 SSO／ForwardAuth 仍待驗收 |
| NAS runtime 設定 | 四份 600 設定及持久 OIDC／MFA／OTP／gateway／website 密鑰已安裝，網站 v0.1.1 已完成正式部署；Portal mailbox 簽章／Worker token 與私有 bucket 已安裝。Portal v0.1.2 的 12 migrations、兩位管理員 bootstrap、OIDC 應用與網站 Member 明確綁定、隔離匣及正式 DNS 已完成；OAuth 應用建立確認待回覆，真實 SAML SP 尚未配置。 |
| Cloudflare | 已登入 HSU Lab；兩個應用網域已切到 NAS tunnel，hsulab-site 的 apex custom domain 已解除，Worker 保留供明確回復。MX／SPF／其他路由未覆寫 |
| Tunnel 入口 | 已依最新要求建立 hsulab-nas-tunnel（b80a2370-5280-4c46-aafc-7489fabb6c82），NAS 容器 healthy／4 connections，Traefik 只允許 172.29.47.3/32，無 LAN 18080 overlay。兩個 CNAME 已切換；只撤回 UDM 的兩條 app route，NAS／assets／WARP 保留。NAS QUIC 全部連線中斷後改 HTTP2，09:25 恢復 4 connections；尚未斷定網路中斷原因，Docker panic 另有確切日誌。 |
| Actions runner | 兩個 repo 的 NAS_DEPLOY_ENABLED=true，hosted runner 經獨立 Access service token＋受限 SSH key 到 NAS；token 被排除於舊廣泛 policy。網站 run 37077451245 與 Portal v0.1.2 run 37081570561 均完成備份／migrate／readiness。Portal 初次部署失敗後只重跑 deploy，重用 API／Dashboard immutable digests，12 migrations 已套用；NAS engine 的持續可用問題另列，成功 run 不等於故障已根除。 |
| DNS | MX 為 Cloudflare Routing；SPF 僅授權 Cloudflare；DMARC 為 p=none，目前都未改寫 |
| 寄信出口 | NAS HTTP IP 140.116.167.101、PTR NXDOMAIN；使用者確認外部不能直連且無法配置 PTR／沒有 VPS。Cloudflare Worker 只需 HTTPS 出站，不使用 NAS SMTP |
| Cloudflare Free | hsulab.net Routing 已啟用；hsulab-mail Worker 已部署；健康、兩個 token 與白名單拒絕檢查已通過；兩位地址已 Verified；寄往張宏宇成大信箱的測試信已獲 Cloudflare 202 接受，收件匣與原始信頭尚未確認 |
| Worker CI 憑證 | 使用者已核准 hsulab-protal-mail-actions（HSU Lab Workers Scripts: Edit，2027-10-04 到期），cloudflare-mail 限制 v* tags，CLOUDFLARE_MAIL_API_TOKEN 已存、MAIL_WORKER_DEPLOY_ENABLED=true。已用同一 Token／Wrangler 發布兩個 Worker，/health 200、匿名 mailboxes 401，清理 cron 17 * * * *。v0.1.2 排隊時 gate 尚未啟用而略過 mail；後續 release 自動更新已啟用，首個 Actions mail job 及真實投遞仍待記錄。 |
| 郵件實作 | Portal 已接 Worker；transport 回傳 provider message ID、區分明確拒絕／429／接受結果不明並解析 Retry-After；原 NAS Postfix 草稿已移除；durable outbox、網站通知 worker 與狀態介面仍待完成 |
| 發佈指令 | 兩 repo 的 release.sh 改核對同一 commit 最新 main push CI 已完成且成功，不重跑本機安裝／全套檢查／build；tag 明確指向被驗證 SHA。一次 CLI 檢查涵蓋 CI 缺少／錯誤 SHA／查詢失敗／dirty checkout 拒絕、dry-run 不發布及正常發布路徑，全部使用假 git／gh，不產生真正 tag／release。GitHub release Actions 仍負責驗證與正式打包，NAS 與 Worker gates 不變 |

## 實作與驗收順序

| 階段 | 必須完成的工作 | 驗收證據 |
| --- | --- | --- |
| 1 身份與權限 | Portal admin 與 website:member/editor/admin 隔離；兩位角色配置與明確 issuer/subject Member 綁定；不依 email 自動認領 | 全域 admin 無網站角色時拒絕網站管理；網站 admin 不取得 Portal 管理；停權／降權／解綁與 60 秒撤銷測試 |
| 2 寄信與 worker | Cloudflare Free Worker、逐一驗證收件人、SPF／DKIM／DMARC alignment；兩 repo outbox 的原子領取、期限／重試／去重、預算、退信／投遞狀態；驗證碼及安全通知優先 | 授權及收件白名單拒絕；寄信失敗不改業務狀態；重啟 outbox 不消失；收件者原始信頭 SPF/DKIM/DMARC pass；Cloudflare 接受、實際投遞與垃圾郵件位置分別記錄 |
| 3 帳號安全 | 最後登入方式保護已完成隔離 DB 驗收；尚缺信箱更新驗證及舊地址通知、管理員復原、Passkey／MFA／社群實際接入 | 真實瀏覽器 WebAuthn、GitHub、Discord；重放、跨帳號、未完成 MFA、最後管理員與復原驗收 |
| 4 三種 SSO | OIDC／SAML／ForwardAuth：登出、token 重用處理、signing key／憑證輪替、SAML SLO、app 授權與直連封鎖 | 真實網站 OIDC；至少兩個实际 SAML SP；實際 Traefik 的 401/403/故障、header 偽造及撤銷時限 |
| 5 Portal 入口 | 分類、搜尋、收藏、最近使用、維護狀態、目錄可見／登入可用／應用角色分離；安全 S3 圖示 | API 契約生成、物件授權、圖片解碼重編碼與配額；桌面／手機／鍵盤 |
| 6 整合與同步 | GitHub／Cloudflare 的供應商身份、受限角色映射、快照與工作表、邀請狀態、驗簽 webhook、SSE、去重、全域預算、Retry-After、逾時先核對 | 同時刷新有界 API 請求；pending 不冒充 accepted；同欄外部變更停止覆蓋；只撤銷平台管理的權限 |
| 7 Infra 管理 | Tunnel／VNet／CIDR／WARP profile 與 DNS／TLS／Traefik 發佈；核准 suffix／upstream；版本化配置代理、原子替換與前版回復 | 實際 WARP 用戶端連線；保留非本平台設定；損壞／離線配置仍使用已驗證前版；巢狀域名憑證 |
| 8 網站內容與成員 | slug 永久轉址已完成本機實作；尚缺媒體庫、版本還原、修訂／審核與受控個人頁；多作者／外部作者、內外頁、隱藏成員與附件 | 欄位／物件越權反向測試；危險 HTML 直送拒絕；草稿／內部資料不入 SSR、搜尋或公開快取；正式 NAS／CDN 轉址驗收 |
| 9 行事曆與預約 | 站內通知與未讀狀態已完成本機 DB／handlers 及 Email→OIDC 手機瀏覽器驗證；尚須 NAS／正式網域驗收、預約改期、期限、雙方衝突、週期／全天／時區；確認後 ICS 與取消說明 | 併發只一筆成功；通知和預約同交易；GET 永不接受／取消；改期維持 UID 並增 SEQUENCE |
| 10 公開交付 | 公開文章／成果／成員 SSR、完整 SEO、分享圖及 ScholarlyArticle；搜尋索引／入口限流；無障礙／reduced-motion／效能 | 首回應正文、私密資料無外洩、canonical/sitemap/schema；手機、鍵盤與測量結果 |
| 11 正式運維 | 網站／Portal／資料／通知 outbox 獨立持久化與備份；異地備份、簽署秘密分離、RPO/RTO、恢復演練、依賴漏洞及威脅分析 | 實際還原 DB/S3/outbox/runtime secrets；分別停止 A、B、worker、事件通道與郵件；審核剩餘漏洞、安全與部署結果 |

多人即時編輯、外部訪客預約、外部行事曆双向同步、ICS 訂閱、會議室／設備、會前提醒、任意版型與付費內容擴充，依原 REQUIREMENTS 的可選／待決標示另確認；不得默默宣稱完成或刪除範圍。

## 免費郵件上線門檻

1. 兩位管理員已完成 Cloudflare destination 驗證。Cloudflare Verified 只代表允許寄到該地址，Portal 帳號仍為 PENDING，需本人完成正式登入碼驗證。
2. 每位新增成員同樣先完成 Cloudflare 驗證，再加到 Worker 雙層收件白名單；不擅自開啟任意收件人或付費服務。
3. Worker 已部署，兩個獨立 token 限於後端，NAS 只需 HTTPS 出站。正式 NAS env 與應用已部署；真人收信仍待確認，本機仍使用 Mailpit，不能把 Mailpit 信件當作正式送達。
4. 驗收收件者原始信頭的 SPF／DKIM／DMARC 與 From alignment；現有 p=none 不是已完成防冒用，盤點其他寄件來源與報告後才收斂 policy。現有 DNS 尚未改寫。
5. 完成兩 repo 的 durable outbox、原子領取、精確 DB 預算、期限、重試與永久失敗狀態。Worker edge 限流是 per-location，不能當全站預算。
6. 驗收 Provider 接受、暫時／永久失敗、實際送達與收件匣位置；不能承諾零垃圾郵件誤判。Free routing-recipient delivery 不提供 Email Sending lifecycle events，不能假造自動 delivered／bounced webhook；先保留 accepted 與未知投遞狀態，實際收件需獨立驗證。沒有 provider 冪等的接受後逾時可能導致重寄，需如實記錄。[Cloudflare event subscriptions](https://developers.cloudflare.com/email-service/platform/event-subscriptions/)。
7. 已存核准的 Worker deployment token 並啟用 mail release job。兩個 Worker 已經 CLI 發布；後續 release 的 Actions mail job 及 NAS 更新結果分別記錄，不能以開關已啟用當作整個發布成功。

## 尚需外部條件／明確選擇

- NAS root 權限、四個持久資料服務、新 NAS tunnel 與受限 Access SSH 已配置；正式 image migration／備份／健康仍以實際 Actions deploy 結果為準。
- NAS 持續可用：既有 fastapi-dls 的探針仍可使 Docker panic，是否暫停待確認；09:25 復原後 Tunnel healthy／4 connections，但網站/API 的私有與公開請求逾時、程序等待 I/O。Portal 靜態前端 200 不等於身份或信箱可用，尚不能宣稱整體正式上線。
- 待確認寄信期限與結果不明的處理規則：登入碼加密保存且 10 分鐘到期；安全／預約通知重試期限建議 24 小時；接受結果不明先待核對，避免盲目重寄。這是提案，尚未當成已核定規則。
- OIDC refresh token 輪替待確認：建議每次續期換新 token，重用舊 token 時由協定庫撤銷該次應用授權（grant），需重新登入；不撤銷其他裝置的中央 session。網站現有去重限同程序，尚須驗證輪替下的併發、回應遺失與重啟行為，不能只改一個設定就宣稱完成。[oidc-provider 9.12.2 rotation policy](https://github.com/panva/node-oidc-provider/blob/v9.12.2/docs/README.md#rotaterefreshtoken)。目前仍維持不輪替，此項是提案。
- 收件匣與原始信頭的實際投遞驗收。Worker CI token 已核准／安裝且實際 CLI 發布成功；兩位已完成 destination 驗證，NAS 不再需要 SMTP PTR／VPS。
- GitHub App／Discord OAuth 實際憑證、管理的 org/team 映射與 Cloudflare account 受限成員角色。
- 至少兩個實際 SAML SP 的 metadata、測試帳號與登出能力。
- SAML SLO 資料與範圍待確認：最小 SP／中央 session／NameID／SessionIndex／到期紀錄，建議只撤銷該次 SSO session；不支援或未回覆的 SP 顯示未完成。這是提案，尚未實作。
- Infra suffix、upstream、profile／VNet、可納管資源與公開範圍。
- 原規格尚待核定的審核／發佈範圍、個人頁自訂和其他產品選擇；實作依賴前再確認。
