# hsulab-web RCE／近 RCE／SSRF／檔案路徑稽核（唯讀）

- Repo：`/home/user/hsulab-web` @ `f53156cb99117aeedbd352085a7347c94efe5b9d`（工作目錄非 git checkout，以現有檔案為準）
- 交叉比對：`/home/user/hsulab-portal`
- 稽核方式：靜態閱讀程式碼與 lockfile。另在 scratchpad 用本機 Bun 1.4.4 做了行為小測（不連正式環境）：Bun fetch、node:http、Bun.serve 遇到 Brotli 的行為，以及路徑解析。`bun audit` 只讀 lockfile。沒有修改 repo、沒有 commit、沒有對正式環境送流量。
- 環境限制：repo 沒有 `node_modules`，所以第三方套件內部的解壓呼叫無法 grep，標為待驗證。github.com 可以讀，osv.dev、bun.sh 和部分部落格被 proxy 擋下。

分類標記：**程式碼已確認**／**依賴版本受影響、入口待驗證**／**正式設定待查**／**已排除**

---

## 總表

| # | 項目 | 嚴重度 | 分類 |
|---|------|--------|------|
| 1 | Bun 1.3.14 內建 Brotli 解碼器 OOB write（CVE-2026-111497） | 高（版本受影響）；目前可利用性：中低 | 依賴版本受影響、入口待驗證（入口已列舉，未發現未登入可控） |
| 1b | Portal API 用 Node 24.20.0 執行（同一 CVE 的 Node 修補版本較新） | 中 | 依賴版本受影響、入口待驗證 |
| 2 | sharp 0.35.5／librsvg 2.63.2（CVE-2026-96889） | — | 已排除（已是修補版） |
| 2b | 成員照片：在格式白名單之前就先 `sharp(input).metadata()`，SVG／TIFF 等都會進解碼器 | 中（縱深防禦） | 程式碼已確認 |
| 2c | multipart 本文在授權檢查前就完整解析，Bun.serve 未設 body 上限 | 低～中（DoS） | 程式碼已確認 |
| 3 | 富文字 HTML 淨化（DOMPurify + jsdom） | — | 已排除 |
| 3b | HTML 頁面 CSP 只有部分生效（script-src 僅 Report-Only），NAS 路由只設 nosniff | 低～中 | 正式設定待查 |
| 3c | 行事曆事件 `url` 使用 `z.url()`，會接受 `javascript:`、`data:` | 低（React 19 會擋 `javascript:`） | 程式碼已確認 |
| 4 | Raw SQL | — | 已排除 |
| 5 | 靜態檔案服務的路徑穿越 | — | 已排除（null byte 會回 500，屬小問題） |
| 6 | child_process／eval／反序列化／原型污染／ReDoS | — | 已排除（小問題：XFF 可偽造，避開單一客戶端限流） |
| 7 | 依賴套件 `bun audit` | — | 已排除（兩個 repo 都是 0 筆） |

---

## 1. Bun Brotli：CVE-2026-111497（Bun advisory GHSA-663w-cv8g-jj2p）

### 1.1 Advisory 查證（已查證，官方來源）
- `https://github.com/oven-sh/bun/security/advisories/GHSA-663w-cv8g-jj2p` 可讀，內容如下：
  - 標題："Bundled brotli decoder has an out-of-bounds write (CVE-2026-111497)"，High，CWE-787。
  - 受影響版本：Bun >= 1.0.21、< 1.4.4。1.4.3 內附 brotli 1.2.0，修補版 **1.4.4** 內附 brotli 1.2.1。用 `bun build --compile` 產生的執行檔必須重新建置。
  - **advisory 列出的受影響 API**：
    1. `fetch()`：預設送出含 `br` 的 `Accept-Encoding`，回應帶 `Content-Encoding: br` 時會自動解碼。
    2. `node:zlib` 的 `brotliDecompress`、`brotliDecompressSync`、`createBrotliDecompress`。
    3. `DecompressionStream("brotli")`。
  - advisory 沒有提到 Bun.serve 的請求本文或 WebSocket permessage。
  - 暫時緩解：沒有全行程的緩解方式。個別 fetch 可加 `decompress: false`，這樣該請求不送 `br`、也不解碼。
- 上游 CVE 對照：`github.com/advisories/GHSA-9v8h-qqgm-4m35`（PyPI brotli）說明問題在 `c/dec/decode.c`，受影響 1.0.3～1.2.0，由「crafted Brotli-compressed stream」觸發，CVSS4 9.2。
- 注意：委託方給的 GHSA-663w-cv8g-jj2p 是 **Bun repo 的 advisory**，在全域 `github.com/advisories/` 查不到（404），要到 oven-sh/bun 底下才查得到。
- Node.js 的修補版本 22.23.4／24.22.1／26.12.1 只見於二手新聞（Help Net Security、BleepingComputer 等），沒有讀到 Node 官方公告，**Node 版本界線未經官方查證**。

### 1.2 版本受影響（證據層級 1：已確認）
- `Dockerfile:2`、`Dockerfile:15` 用 `FROM oven/bun:1.3.14`，`package.json` 的 `"packageManager": "bun@1.3.14"`，`AGENTS.md` 寫明正式服務用 Bun 1.3.14。1.3.14 落在 1.0.21～1.4.3 之間，**受影響**。
- `deploy/compose.yaml` 的 `app` 與 `booking-expiry` 兩個服務用同一個映像，都受影響。

### 1.3 解碼入口列舉（證據層級 2：有可達的解碼入口）

本機 Bun 1.4.4 行為小測（scratchpad 內的 `t/br.mjs`）：
- `fetch()` 送出 `Accept-Encoding: gzip, deflate, br, zstd`，並自動解開 br 回應。**會解碼**。
- `node:http` 的 `http.get` 不送 Accept-Encoding，也不解碼 br。**不會解碼**，所以 web-push 與 AWS SDK node handler 這類走 node:http(s) 的路徑不會觸發。
- Bun.serve 收到帶 `Content-Encoding: br` 的請求本文時，原樣交給程式。**不會解碼**。
- 這些行為是在 1.4.4 上量的，沒有在 1.3.14 重測。但 advisory 已明列 fetch 會解碼，與觀察一致。

Web 程式碼中所有伺服器端解壓入口：

| 入口 | file:line | 目的地 | URL 由誰控制 | redirect | 協定 | 誰能觸發 | 回應能否被攻擊者控制 |
|---|---|---|---|---|---|---|---|
| OIDC discovery、token、userinfo、revocation、end-session（openid-client 6.8.8 走全域 fetch） | `src/features/auth/server/identity.server.ts:111-129`、`:493-501` | `WEBSITE_OIDC_ISSUER`（Portal） | 環境變數。`:91-97` 要求 issuer 只能是 origin，loopback 以外一律 https | oauth4webapi 預設 manual；discovery 檢查 issuer | https | **未登入使用者**可以啟動登入／callback，間接觸發 discovery 與 token 交換 | 否。回應來自 Portal，經 Cloudflare 與 Traefik，可能被壓成 br，但壓縮串流由可信方產生 |
| 中央帳號目錄 | `identity.server.ts:520-538` | `${issuer}/api/v1/member-directory` | 環境變數；query 由程式設定 | `redirect:"error"` | https | 已登入管理者（member-accounts.functions） | 否（Portal） |
| Crossref DOI／標題查詢 | `src/features/publications/server/crossref.server.ts:41-80`、`:123`、`:133` | `https://api.crossref.org` 固定主機；DOI 經 `encodeURIComponent` | 固定主機 | `redirect:"error"` | https | **已登入成員**（`publication-admin.functions.ts:383/393/401` 會呼叫 `member(identity)`） | 間接：成員只能控制查詢字串，JSON 內容來自 Crossref 的 metadata，**壓縮後的位元組**由 Crossref／CDN 產生，攻擊者無法構造畸形 br 串流。有 2MB 上限（`:67`），但上限算的是解碼後大小 |
| 郵件 Worker | `src/features/notifications/server/mail.server.ts:24-31` | `MAIL_WORKER_URL` | 環境變數 | `redirect:"error"` | 依環境變數 | 背景投遞 | 否。而且 `body.cancel()` 不讀本文 |
| Mailpit（開發用） | `mail.server.ts:40-51` | `MAILPIT_URL` | 環境變數 | 預設 follow | http | 開發環境 | 否 |
| Umami | `src/features/analytics/server/umami.server.ts:61`、`:92` | `UMAMI_API_URL` | 環境變數（`:29-33` 限 http/https） | 未設定 | 依環境變數 | 管理者看分析頁 | 否（自架的 Umami；若用 http 則可被路徑上的人竄改，見下方說明） |
| Google Search Console | `src/features/analytics/server/search-console.server.ts:117`、`:152` | `token_uri`（取自服務帳號 JSON，預設 `oauth2.googleapis.com`）、`searchconsole.googleapis.com` | 環境變數或密鑰 JSON | 未設定 | https | 管理者 | 否 |
| Dockerfile HEALTHCHECK | `Dockerfile:27` | `127.0.0.1:3000/healthz` | 固定 | — | http | 容器本身 | 否（而且 compose 已停用 healthcheck） |
| Web Push（web-push 3.6.7） | `src/features/notifications/server/web-push.server.ts:35` | 瀏覽器提供的 endpoint，`isPushEndpoint` 限定 4 個推播服務網域（`:60-78`、`preferences.server.ts:143`） | 使用者（白名單內） | — | https | 已登入成員 | **不解碼**（走 node:https） |
| S3（@aws-sdk/client-s3） | `src/features/members/server/media.server.ts:112-139` | `S3_ENDPOINT` | 環境變數 | — | — | 讀寫照片 | 推定不解碼（Node handler 走 node:http）。**待驗證** |

- `src/`、`deploy/`、`test/` 都沒有 `node:zlib`、`DecompressionStream`、`brotli` 的使用（grep 無結果）。
- `undici@8.12.3`（`bun.lock:1381`）只是 jsdom 的依賴。`rich-content.server.ts:5` 用 `new JSDOM("")`，不載入外部資源，因此推定不會 fetch。
- 第三方套件內部是否呼叫 zlib brotli：沒有 node_modules，**待驗證**。建議在映像內執行 `grep -rl "createBrotliDecompress\|brotliDecompress\|DecompressionStream" node_modules`。
- 背景 worker：`deploy/compose.yaml` 的 `booking-expiry` 只設 `DATABASE_URL`，只接 `database` 網路，沒有 `env_file`。依此設定，`mailConfigured()` 與 `pushPublicKey()` 都會是假，worker 不會對外 fetch。worker 如何取得郵件／推播設定屬於**正式設定待查**。

### 1.4 未登入外部使用者能否控制輸入（證據層級 3：**未發現**）
- 所有會解碼的 fetch 都是固定主機或由環境變數決定的主機。使用者輸入最多只到 query 或 path，而且都編碼過。沒有連結預覽、遠端圖片抓取、ORCID 查詢或使用者提供 URL 的伺服器端抓取，**也沒有 SSRF**。
- 未登入使用者能觸發的只有 OIDC 流程，回應來自 Portal。若要利用，攻擊者必須先控制 Portal、Cloudflare 或 Traefik，或能 MITM TLS。
- 結論：**版本受影響：是**；**有可達的解碼入口：是**（OIDC、Crossref 等 fetch）；**未登入外部使用者可控的壓縮串流：未發現**。

### 1.5 細項
- 嚴重度：高（官方 advisory）。依本專案目前的攻擊面，實際可利用性為**中低**。
- 可信度：高（官方 advisory 加上程式碼確認）。
- 前提：上游（Portal、Crossref 或其 CDN、Umami）被入侵或被 MITM，送回惡意 br 串流。
- 影響：Web 行程記憶體毀損，可能導致 RCE。行程持有 DB 連線、S3 金鑰、OIDC client secret、session secret。容器有 `cap_drop: ALL` 和 `no-new-privileges`，可以減輕但無法阻止。
- 既有控制：主機固定、https、`redirect:"error"`、timeout、Crossref 有大小上限。
- 建議修法：
  1. `Dockerfile:2/15` 升到 `oven/bun:1.4.4` 或更新版，同步 `package.json` 的 packageManager、`mise.toml` 與 AGENTS.md，再重建映像（兩個服務共用映像）。
  2. 升級前的暫時措施：對外 fetch 加 `decompress: false`，至少 Crossref 與 Umami。openid-client 可用 `customFetch` 包一層加上 `decompress: false`。
- Regression test：
  - 本機啟動一個 `Bun.serve`，回 `Content-Encoding: br` 的 JSON。用 node:test 斷言 `requestWorks()` 帶了 `decompress:false`，或斷言 Accept-Encoding 不含 br。
  - 在 CI 加檢查：`bun --version` 必須 >= 1.4.4，Dockerfile 的 `FROM` 版本也要比對。

### 1b. Portal（交叉比對）
- `/home/user/hsulab-portal/Dockerfile` 的 runtime 是 `node:24.20.0-bookworm-slim`。`package.json:10` 的 `"start:api": "node apps/api/src/server.ts"`，所以 API **實際由 Node 執行**；Bun 1.3.14 只用於安裝和建置。
- 依二手來源，Node 24 的修補版是 24.22.1，因此 24.20.0 可能受影響（**Node 官方公告未查證**）。
- Node 的全域 fetch（undici）同樣會解 br。入口有：`apps/api/src/lib/mail.ts:69`、`features/admin/status-routes.ts:84`（MAIL_WORKER_URL）、`features/mailbox/routes.ts:174`（MAILBOX_WORKER_ORIGIN）、`features/app-routes/gateway-agent.ts:440-586`（portal 自身）。都是環境變數決定的主機。
- `idp/saml.ts:168` 的 `inflateRawSync` 處理 deflate，不是 Brotli，而且有 `maxOutputLength: 65_536`。
- 分類：依賴版本受影響、入口待驗證。建議把 Node 升到官方公告的修補版。

---

## 2. Sharp 與圖片

### 2.1 sharp 版本與 CVE-2026-96889（已排除）
- `github.com/advisories/GHSA-wq5f-xc86-pv6w` 已查證：「sharp: Vulnerability in librsvg dependency CVE-2026-96889」，受影響 < 0.35.5，修補版 **0.35.5**（內附 librsvg 2.63.2），CWE-416，CVSS4 8.9，由 SVG 輸入觸發。官方緩解是 `sharp.block({ operation: ["VipsForeignLoadSvg"] })`。注意 advisory 的 CVE 欄位寫 "No known CVE"，與標題不一致。
- Web 的 `bun.lock:1327` 是 `sharp@0.35.5`，`:299` 是 `@img/sharp-libvips-linux-x64@1.3.4`，`:315` 是 `@img/sharp-linux-x64@0.35.5`。Dockerfile 用 `--frozen-lockfile`。
- 實際取得 `@img/sharp-libvips-linux-x64@1.3.4` 的 `versions.json`，內容為 `rsvg 2.63.2`、`vips 8.18.7`、`xml2 2.15.4`、`heif 1.23.5`、`tiff 4.7.2`，**已是修補版**。
- Portal 的 `bun.lock:27/83/1264` 也是 `sharp 0.35.5`（精確版本），libvips 同為 1.3.4。
- 次要：Web 的 `package.json` 寫 `"sharp": "^0.35.5"`（範圍版本），重新解析時可能升級，但不會降級。

### 2.2 成員照片處理流程（程式碼已確認：解碼器的攻擊面大於必要）
- 入口 `src/features/members/server/member-photo.functions.ts:124-153`（`uploadMemberPhoto`，POST server function）。
- 順序：
  1. 框架先完整解析 multipart（validator `:125-128` 只檢查是不是 FormData）。**這一步在授權之前**。
  2. `:141` 檢查 `file.size > 8MB`，**在授權之前**，但本文已經讀進記憶體。
  3. `:142` 先 `currentIdentity()`，接著 `storeMemberPhoto` 的 `:65` 執行 `authorize`：本人或管理者才可以。
  4. `:67-71` 查 DB 確認 member 存在。
  5. `:72` `processPhoto`，這時 **sharp 才開始解碼**。
  - 結論：**授權在 sharp 解碼之前完成**。未登入者無法讓 sharp 解析圖片。任何一位已登入成員都可以（上傳自己的照片）。
- `media.server.ts:62-79`：
  - `:68` 建立 `sharp(input, { failOn:"error", limitInputPixels:50_000_000 })`（lazy，尚未解碼）。
  - `:69` 執行 **`sharp(input).metadata()`，沒有 `limitInputPixels`、沒有 `failOn`，而且在 `:70` 的格式白名單之前**。libvips 會依內容嗅探選 loader：SVG 會交給 librsvg 解析整份 XML 來取得尺寸，TIFF、HEIF、GIF 等也都會進各自的解碼器。之後才在 `:70` 拒絕非 `jpeg/png/webp/gif/heif` 的格式。
  - 程式註解 `:18` 寫「SVG and other vector or document formats are refused」，**但拒絕發生在 parser 已經看過資料之後**。
  - 白名單包含 `gif`、`heif`（libheif 解碼面較大）。
- 對照 Portal 的 `apps/api/src/features/application-icons/storage.ts:23-31`：先比對 magic bytes（PNG、JPEG、RIFF/WEBP）才呼叫 sharp，並設 `limitInputPixels:16M`、`failOn:"warning"`、`.timeout({seconds:5})`、拒絕多頁影像。Web 少了這些措施。
- 分享圖 `src/features/site/server/site-seo.server.ts:41-56`：同樣在 `:44` 先 `metadata()` 再檢查白名單。但 `site-seo.functions.ts:167-173` 先 `admin(identity)` 再檢查 `file.type`（瀏覽器提供，可偽造），所以只有管理者能觸發。
- 輸出與檔名：
  - 物件鍵固定為 `members/${memberId}/${kind}.webp`（`media.server.ts:54`），memberId 由 `idSchema` 限定為 `^[A-Za-z0-9_-]{8,128}$`（`member-photo.functions.ts:20-24`）且須存在於 DB；kind 是 enum。**不使用上傳檔名**，不寫本機檔案系統，存放在私有 S3。
  - 讀取路由 `src/routes/media/members/$id/$kind.ts:19-54` 用固定的 `image/webp`、`nosniff`、`CSP default-src 'none'`，重新驗證 id 格式，未公開的成員需要本人或管理者身分。分享圖 `src/routes/media/site/share-image.ts` 同樣如此。**未發現路徑穿越或內容型別問題**。
  - 輸出是重新編碼的 WebP 或 JPEG，不保留 metadata。
- 嚴重度：中（縱深防禦；目前 librsvg 已修補，沒有已知可利用漏洞）。可信度：高。
- 前提：任一已登入成員（低權限即可），加上未來 libvips 的某個 loader 出現零日漏洞。
- 影響：解碼器漏洞可導致 Web 行程 RCE。另外 50MP 解碼約需 200MB 以上記憶體，沒有併發限制，也沒有 `.timeout()`，可造成記憶體 DoS。
- 建議修法：
  1. 在呼叫 sharp 之前比對 magic bytes（照 Portal 的做法），只放行 JPEG、PNG、WebP，視需要加 GIF 或 HEIF。
  2. 模組載入時執行 `sharp.block({ operation: ["VipsForeignLoadSvg","VipsForeignLoadSvgBuffer","VipsForeignLoadTiff","VipsForeignLoadPdf","VipsForeignLoadMagick","VipsForeignLoadJp2k","VipsForeignLoadFits","VipsForeignLoadMatrix","VipsForeignLoadCsv","VipsForeignLoadVips"] })`，或改用 `sharp.unblock` 白名單。
  3. `metadata()` 改由同一個帶 `limitInputPixels`、`failOn` 的 instance 呼叫，並加上 `.timeout({ seconds: 5 })`。
  4. 用 `sharp.concurrency(1)` 或行程內 semaphore 限制同時處理的照片數。
  5. 評估是否從白名單移除 heif、gif。
- Regression test：
  - `processPhoto(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))` 應拋出 `UNSUPPORTED`，並以 spy 斷言 sharp **沒有被呼叫**。
  - 輸入最小 TIFF 與 PDF 的位元組，同樣斷言回傳 `UNSUPPORTED`。
  - 斷言 `sharp.block` 生效：直接對 SVG 呼叫 `sharp(svg).metadata()` 時應 reject。

### 2.3 請求本文大小（程式碼已確認，低～中）
- `deploy/server.mjs:6-52` 的 `Bun.serve` 沒有設定 `maxRequestBodySize`，Bun 預設上限是 128MB。
- `uploadMemberPhoto` 和 `uploadShareImageFn`（`site-seo.functions.ts:159-163`）的 validator 都在授權之前解析 FormData。CSRF middleware（`src/start.ts`）擋得了瀏覽器跨站請求，但擋不了 curl 自行帶上 Origin 標頭。因此**未登入者**可以反覆送接近 128MB 的 multipart，消耗記憶體。
- `src/routes/api/notifications/act.ts:36-37` 先 `request.text()` 讀完整份本文，再檢查是否超過 1000 字元。
- 建議：`Bun.serve({ maxRequestBodySize: 10 * 1024 * 1024 })`。也可以在 Traefik 加 buffering middleware，`maxRequestBodyBytes` 設約 10MB（正式設定待查）。`act.ts` 先檢查 `content-length`。
- Regression test：用 `deploy/check-server.mjs` 送 20MB 本文，預期 413；對 `act.ts` 送 2KB，預期 413，且不會讀取全文。

---

## 3. HTML、XSS、CSP

### 3.1 富文字淨化（已排除）
- 伺服器端 `src/features/rich-text/server/rich-content.server.ts:41-108`：DOMPurify 3.4.17 搭配 jsdom 30.1.1。
  - 標籤白名單（`:8-39`），無 svg、math、style、script、iframe、form、template（`:67-77`）。
  - 屬性白名單（`:45-65`），`ALLOW_DATA_ATTR:false`。
  - `style` 拆解後只留 color、background-color、text-align（`:81-91`），正規式是線性的，無 ReDoS。
  - 移除所有 class（`:97`）。`input` 只保留 disabled 的 checkbox（`:92-95`）。
  - href 經 `isAllowedContentHref`（`src/features/rich-text/lib/content-links.ts`）檢查：只允許 `#`、單斜線開頭的相對路徑、http、https、mailto、tel；拒絕控制字元、空白和反斜線。
  - 長度上限 80,000 字元（`:42`）。
- 公開輸出在**渲染時重新淨化**：
  - 文章：`public-posts.functions.ts:268` 經 `anchorHeadings` 後輸出到 `post-detail-page.tsx:109`。
  - 自訂頁：`public-detail.functions.ts:80` 輸出到 `custom-page.tsx:26`。
  - 研究成果：`public-output.server.ts:88` 輸出到 `output-detail.tsx:151`。
  - 成員簡介：`public-members.functions.ts:230` 輸出到 `member-profile-page.tsx:178`。
  - 預覽：`content-admin.functions.ts:155` 與 `publication-admin.functions.ts:61` 在伺服器淨化。
  - 用戶端 `tiptap-html.ts:8` 只用於預覽。
- 其餘 `dangerouslySetInnerHTML`：`__root.tsx:133` 是常數 `HOME_INTRO_SCRIPT`，`brand/components/logo.tsx:49` 是常數 SVG。
- JSON-LD：`src/features/site/lib/structured-data.ts:1-3` 把 `<` 換成 `<`，可防止 `</script>` 截斷。由 `__root.tsx:115`、`content/lib/post-route.ts:94/118`、`blogs/series/$slug.tsx` 使用。**已排除**。
- Email：`mail.server.ts:19` 只送純文字 `{to, subject, text}`。HTML 由 Portal 的 `apps/mail-worker/worker.ts:101` 產生，會跳脫 `& < >`；`:84-89` 拒絕主旨含 CR、LF、NUL 或超過 160 字元。Web 端 `booking/lib/notification-content.ts:61` 會把標題中的控制字元換掉。**已排除**。

### 3.2 CSP 與安全標頭（正式設定待查）
- `deploy/server.mjs` 與 TanStack Start 都沒有為 HTML 回應設定 CSP、HSTS、frame 或 nosniff 標頭。只有 media、sitemap、calendar-feed、act 這幾個路由個別設定。靜態檔案（`server.mjs:39-46`）也沒有 nosniff。
- Portal 的部署設定中：
  - k8s `deploy/k8s/render.mjs:264-281` 對 web 套用 `https-origin`：nosniff、frameDeny、`Referrer-Policy: no-referrer`、HSTS；強制執行的 CSP 只有 `base-uri 'self'; object-src 'none'; frame-ancestors 'none'`，**`script-src 'self'` 只在 Report-Only**。
  - NAS `deploy/nas/routes.yaml:7-11` 只有 `contentTypeNosniff`，**沒有 CSP、Referrer-Policy、frame 保護**。
  - Web 的 `deploy/compose.yaml` 引用 `TRAEFIK_APP_IP` 與 `HSULAB_ROOT`，看起來是 NAS 部署。
  - `src/features/auth/lib/same-origin.ts:3` 的註解假設站台送出 `no-referrer`，在 NAS 設定下不成立。實際影響不大，因為瀏覽器會正常送 Origin。
- 嚴重度：低～中（這是縱深防禦。淨化目前看來可靠，但沒有可強制執行的 script-src 作為最後防線）。
- 建議：確認正式環境用哪一套 Traefik 設定。逐步把 `script-src` 轉成強制執行（`HOME_INTRO_SCRIPT` 與 JSON-LD 需要 nonce 或 hash；Umami 的 tracker 網域要加入白名單）。NAS 路由補上 frameDeny、Referrer-Policy、HSTS。
- Regression test：Portal 已有 `deploy/k8s/check-ingress.mjs:39-49`，NAS 的 routes.yaml 應加上同類斷言。

### 3.3 行事曆事件 URL 的協定（程式碼已確認，低）
- `src/features/booking/server/booking.functions.ts:33`、`:117` 用 `url: z.url().max(2000)`。在 scratchpad 實測 zod 4.6.7：`z.url()` 會接受 `javascript:alert(1)` 和 `data:text/html,x`。
- 輸出位置：`src/features/booking/components/event-details.tsx:339`、`:363` 的 `<a href={view.url}>`，`isPublic` 的事件會讓公開訪客看到。`calendar-feed.server.ts:118` 也會把 URL 放進 ICS。
- 既有控制：React 19.3 會把 `javascript:` 的 href 換成拋錯的 URL；瀏覽器禁止頂層導向到 `data:`。
- 嚴重度：低。可信度：中（依賴 React 行為，未在本環境實測）。
- 建議：改成 `z.url({ protocol: /^https?$/ })`，或沿用 `isAllowedContentHref`。
- Regression test：booking schema 對 `javascript:`、`data:`、`vbscript:` 應回 INVALID。

---

## 4. Raw SQL（已排除）
- `$executeRawUnsafe` 只有 `src/features/members/server/member-account-merge.server.ts:162-172`。識別字 `${table}` 和 `${parent}` 來自常數陣列 `["PublicationAuthor","PostAuthor"] as const`（`:159-160`），值用 `$1`、`$2` 參數綁定（holderId、targetId）。**安全**。
- 其他 raw 查詢全部使用 tagged template `$queryRaw`／`$executeRaw`，插值都會參數化：
  - `notification-email.server.ts:21`、`admin-recipients.server.ts:48`、`delivery.server.ts:22`、`action-tokens.server.ts:56`
  - `booking-expiry.server.ts:12`、`member-purge.server.ts:106`、`member-directory.functions.ts:116`、`member-deletion.functions.ts:41`
  - `content-admin.functions.ts:609/725/726`、`publication-admin.functions.ts:554`
  - `member-account-merge.server.ts:142-154`、`:240`
- 沒有使用 `Prisma.raw`、`Prisma.sql`、`Prisma.join`，也沒有用動態鍵組 `orderBy`。
- 建議：加一條 lint 規則（或 grep 檢查），禁止新增 `$queryRawUnsafe`／`$executeRawUnsafe`，現有的 `member-account-merge.server.ts` 除外。

## 5. 靜態檔案服務 `deploy/server.mjs`（已排除，附小問題）
- `:30` 用 `resolve(root, "." + decodeURIComponent(url.pathname))`，`:34` 檢查 `startsWith(root + sep)`。本機 Bun 實測：
  - `/..%2f..%2fetc%2fpasswd` 解析成 `/etc/passwd`，前綴檢查為 false，回 **404**。
  - `/%2e%2e/etc/passwd` 會被 URL 正規化，留在 root 內。
  - 錯誤的百分比編碼讓 `decodeURIComponent` 拋錯，回 **400**（`:31-33`）。
  - `%00`：`Bun.file()` 對含 null byte 的路徑**拋錯**（「without null bytes」），而 `:37-38` 沒有 try/catch，所以會回 500。不會造成檔案存取，屬小問題；建議在 try 區塊內處理，或先拒絕含 `\0` 的路徑。
- 符號連結：`public/` 內沒有 symlink（`find -type l` 無結果），`dist/client` 是建置產物，不含使用者上傳內容。上傳檔放在私有 S3，**不在本機檔案系統**。
- 未設 `X-Content-Type-Options`（`:39-46`），NAS 與 k8s 的 Traefik 都會補上 nosniff。由 `file.type` 推斷 Content-Type，可接受。
- `deploy/check-server.mjs:24-25` 已有穿越測試（`/..%2fserver%2fserver.js` 預期 404）。建議再加 `%00`（預期 400）以及 `%2e%2e%2f` 的變體。
- Host 改寫：`:13-20` 只有對端 IP 在 `TRUSTED_PROXY_IPS` 內時，才把 URL 改成 `WEBSITE_PUBLIC_ORIGIN`。`:22-24` 只有來自可信代理時才採用 `cf-connecting-ip`。設計正確。

## 6. 其他
- child_process 只在建置或開發腳本中出現：`deploy/generate-brand-assets.ts:4`（spawnSync）、`deploy/check-server.mjs:2`。這些不在 runtime 映像中執行（Dockerfile 只複製 `server.mjs` 與 `bootstrap-member.ts`）。**已排除**。
- 沒有 `eval` 或 `new Function`。動態 `import()` 的參數都是常數（`booking-topics.ts:96/105`、three、tour-runner）。**已排除**。
- 反序列化：TanStack server function 用 seroval 反序列化，`package.json` 的 overrides 釘在 `seroval@1.6.11`，`bun audit` 沒有回報。`JSON.parse` 的結果都會經過 zod，例如 `member-photo.functions.ts:138`（strictObject）、`act.ts:40` 接 `act.server.ts:13`（strictObject）。
- 原型污染：
  - `act.server.ts:48` 執行 `topic?.actions?.[action]`，而 `action` 的正規式 `^[a-z_]{1,40}$` 允許 `__proto__`。
  - 但 `action-tokens.server.ts:56-60` 在 SQL 要求 `${action} = ANY("actions")`，必須先通過 DB 白名單，所以無法利用。**已排除**。建議仍改用 `Object.hasOwn` 或 `Map`。
  - 物件展開的來源都是 zod 驗證過的資料（zod 會剝除未知鍵）。
- ReDoS：沒有用輸入建構的 `new RegExp`。公開輸入的正規式都是線性的（DOI `^10\.\d{4,9}\/\S+$`、id、safeColor）。**已排除**。
- 限流：`src/routes/api/notifications/act.ts:29-32` 直接取 `x-forwarded-for` 或 `x-real-ip`，沒有使用 `server.mjs` 設定的可信 `request.ip`，因此每個客戶端的限流（每 10 分鐘 30 次）可被偽造標頭繞過。全站上限 600 次（`:33`）仍然有效，token 是 32 位元組隨機值。嚴重度低。建議改用 `request.ip`。
- Search Console 的 `token_uri`（`search-console.server.ts:24/54/117`）來自服務帳號 JSON，屬於操作者設定。若 JSON 被替換，可能把簽好的 JWT assertion 送到其他主機，但這不是外部可控的輸入。

## 7. 依賴套件
- `bun audit`（Bun 1.4.4，只讀 lockfile）：Web 檢查 672 個套件、0 筆；Portal 檢查 659 個套件、0 筆。
- `package.json` 的 `check` 會忽略 `GHSA-fc5q-39xc-vjpf`。查證結果：這是 picomatch 的 ReDoS（CVE-2026-112366），已於 2026-11-18 **撤回**，而且只用在建置期，忽略合理；可以移除這個 ignore。
- `bun audit` 不涵蓋 **runtime 本身**：Bun 1.3.14（第 1 項）與 Portal 的 Node 24.20.0（第 1b 項）要另外追蹤。
- 重點版本：dompurify 3.4.17、jsdom 30.1.1、openid-client 6.8.8、web-push 3.6.7、undici 8.12.3（override）、seroval 1.6.11（override）、@aws-sdk/client-s3 3.1141.0、sharp 0.35.5 / libvips 1.3.4。

## 建議優先順序
1. **Bun 升到 1.4.4 以上並重建映像**（Web 的 app 與 worker）。Portal 的 Node 升到官方公告的修補版。升級前，對外 fetch 先加 `decompress:false`。
2. 照片與分享圖：在 sharp 之前比對 magic bytes、`sharp.block` 封鎖 SVG／TIFF／PDF 等 loader、metadata 也套用 `limitInputPixels`、加 `.timeout`、限制併發。
3. `Bun.serve` 設 `maxRequestBodySize`，或在 Traefik 限制本文大小。
4. 確認正式 Traefik 的安全標頭，把 CSP 的 script-src 轉成強制執行。
5. 小問題：事件 URL 限 http/https；`act.ts` 改用 `request.ip`；`server.mjs` 處理 null byte；移除已撤回 advisory 的 ignore。

## 來源
- [Bun GHSA-663w-cv8g-jj2p](https://github.com/oven-sh/bun/security/advisories/GHSA-663w-cv8g-jj2p)（官方，已讀）
- [GHSA-9v8h-qqgm-4m35（PyPI brotli，CVE-2026-111497）](https://github.com/advisories/GHSA-9v8h-qqgm-4m35)（已讀）
- [sharp GHSA-wq5f-xc86-pv6w（CVE-2026-96889）](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)（已讀）
- [picomatch GHSA-fc5q-39xc-vjpf（已撤回）](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)（已讀）
- 二手來源，只用於 Node 版本界線，未經官方查證：[Help Net Security](https://helpnetsecurity.com/2026/10/27/node2shell-broccoli2shell-vulnerability-cve-2026-111497)、[BleepingComputer](https://bleepingcomputer.com/news/security/critical-http2shell-brotli-vulnerability-triggers-emergency-patches)、[The Hacker News](https://thehackernews.com/2026/10/brotli-decoder-flaw-behind-nodejs-rce.html)
