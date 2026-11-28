# hsulab-portal RCE／近 RCE 路徑唯讀稽核

- Repo：`/home/user/hsulab-portal` @ `07e50f28f5a6bf08bdf190fb5f4675da2e9ac502`
- 日期：2026-11-28
- 方式：唯讀閱讀原始碼、`bun.lock`；以 `npm pack` 取得 samlify 2.13.1／@authenio/samlify-validate-with-xmllint 1.0.2 原始碼（只解壓、未執行）到 scratchpad；本機只做兩個無害的行為驗證（Node base64 解碼差異、UTF-16 字串繞過 regex 後 xmllint 是否處理 DTD），以及一個 regex 時間複雜度量測。未修改 repo、未 commit、未對正式環境送出流量、未寫 exploit。
- 依賴公告比對：npm registry bulk advisory API（`registry.npmjs.org/-/npm/v1/security/advisories/bulk`，資料源為 GitHub Advisory DB）。以已知受影響版本做過正向對照（samlify 2.9.0、xmldom 0.8.2、sharp 0.32.5 均正確回報），確認 API 有效。
- 無法連線：`security-tracker.debian.org`、`deb.debian.org`、`sources.debian.org`（agent proxy 拒絕）、GitHub `/advisories` REST（session 限制）。Debian libxml2 套件版本／CVE 狀態因此標 **待確認**；若要完成此項，需在 session 網路設定允許 `security-tracker.debian.org`。

## 分類定義

| 分類 | 意義 |
|---|---|
| 程式碼已確認 | 由原始碼（必要時加本機行為驗證）確認問題存在 |
| 依賴版本受影響、入口待驗證 | 依賴版本落在公告範圍，但是否有可達的解析入口尚未證實 |
| 正式設定待查 | 程式碼行為取決於正式環境設定／外部基礎設施 |
| 已排除 | 檢查後判定不成立或目前無可達路徑 |

三個層次分開陳述：**(a) 版本受影響** ≠ **(b) 存在可達的 decode/parse 入口** ≠ **(c) 未驗證的外部使用者能控制輸入**。

## 總表

| # | 項目 | 嚴重度 | 可信度 | 分類 | (a) | (b) | (c) |
|---|---|---|---|---|---|---|---|
| F1 | SAML Redirect：UTF-16 編碼可繞過 `<!DOCTYPE`／`<!ENTITY` 黑名單，讓 xmllint 處理 DTD 與外部實體（開啟本機檔案） | 中（近 RCE 攻擊面：未驗證輸入直接進原生 C parser） | 高 | 程式碼已確認 | 待確認 | 是 | 是 |
| F2 | xmllint 子程序繼承整個 `process.env`（DATABASE_URL、SAML/MFA/S3 金鑰等） | 中（放大器：一旦 libxml2 出現 RCE，等於拿到全部秘密） | 高 | 程式碼已確認 | — | 是 | 是 |
| F3 | SAML `/sso/*`：未驗證、無速率／並行上限，每個請求 spawn 一個 xmllint（最長 3 秒） | 中（DoS） | 高 | 程式碼已確認＋正式設定待查（邊緣是否有 WAF／限流） | — | 是 | 是 |
| F4 | Portal 預檢與 samlify 對 `SAMLRequest` 的解碼不一致（`decodeURIComponent` 差異） → 預檢的大小與 DTD 檢查可能檢查到「另一份」位元組 | 低 | 中（差異已驗證；能否做出雙重有效的 deflate 串流未驗證） | 程式碼已確認（差異）／利用待驗證 | — | 是 | 是 |
| F5 | 收信 HTML 轉文字的 `/<!--[\s\S]*?-->/g`、`/<head\b[\s\S]*?<\/head>/gi` 是二次方複雜度，任何外部寄件人都可阻塞 API event loop | 中（DoS，影響同程序的登入／OIDC／SAML） | 高 | 程式碼已確認＋正式設定待查（Email Routing 是否 catch-all） | — | 是 | 是 |
| F6 | libxml2（bookworm 的 `libxml2-utils`）CVE 狀態 | 待確認 | 低 | 依賴版本受影響、入口待驗證 | 待確認 | 是（xmllint `--schema`） | 是 |
| F7 | application-sso OpenSSL 呼叫（`sh -c`） | 資訊 | 高 | 已排除（無注入） | — | — | 否（slug 有 regex） |
| F8 | sharp 0.35.5／CVE-2026-96889（librsvg） | 資訊 | 高 | 已排除（版本已修補，SVG 在 decoder 之前就被擋） | 否 | 否 | 否 |
| F9 | 收信 HTML 呈現（DOMPurify＋sandbox iframe＋CSP） | 低 | 高 | 已排除 RCE／XSS；CSS regex 可繞過但有 CSP 第二層 | — | 是 | 是 |
| F10 | SSRF（web push、gateway upstream、Prometheus／NAS／Mail Worker／供應商） | 低 | 高 | 已排除（allowlist／固定設定）；upstream CIDR 範圍屬正式設定待查 | — | — | 部分 |
| F11 | 其他 sink（eval／vm／動態 import／raw SQL／檔案路徑／解壓縮／反序列化） | — | 高 | 已排除 | — | — | — |
| F12 | npm 依賴公告 | — | 高 | 已排除（lock 內 659 個套件版本均無已知公告） | 否 | — | — |
| F13 | 執行階段映像包含 devDependencies（wrangler／miniflare／workerd 等） | 低（攻擊面加固） | 高 | 程式碼已確認 | — | 否 | 否 |
| F14 | dashboard nginx 沒有 CSP 標頭（NAS 部署路徑） | 低 | 中 | 正式設定待查 | — | — | — |

---

## F1　SAML：UTF-16 繞過 DTD 黑名單，xmllint 處理 DTD／外部實體

- **嚴重度**：中。不是直接 RCE，但未驗證的網際網路使用者可以把含 DTD 的 XML 送進原生 libxml2 parser；外部實體會開啟本機檔案。
- **可信度**：高（原始碼加本機行為驗證）。
- **分類**：程式碼已確認。

**file:line**
- `apps/api/src/idp/saml.ts:208-236`：`GET /sso/:slug` 在 `authenticated()`（`:265`）**之前**就呼叫 `validateRequest()`。
- `apps/api/src/idp/saml.ts:165-170`：Portal 預檢：base64 → `inflateRawSync(maxOutputLength 65_536)` → `.toString("utf8")` → `/<!DOCTYPE|<!ENTITY/i`，接著呼叫 `idp.parseLoginRequest(sp,"redirect",…)`。
- samlify 2.13.1 `build/src/flow.js:119-129`：redirect flow 先 `inflateString(decodeURIComponent(content))`，再 `libsaml.isValidXml(xmlString)`，**簽章驗證在 `:155-159` 才進行**，所以 xmllint 一定比簽章檢查先跑。
- `apps/api/src/idp/saml.ts:96`：`saml.setSchemaValidator({ validate: validateSamlXml })`。
- `apps/api/src/idp/saml-validator.ts:13`：同樣的 ASCII regex 黑名單；`:16`：`xmllint --nonet --noout --schema … -`，stdin 寫入 `child.stdin.end(xml)`（`:30`）。

**機制**
1. `.toString("utf8")` 把 UTF-16LE 位元組（`3C 00 21 00 44 00…`）轉成夾著 `\u0000` 的字串，`/<!DOCTYPE/i` 比對不到。
2. `child.stdin.end(xml)` 把字串以 UTF-8 寫回，ASCII 範圍的 UTF-16LE 位元組會原樣還原。
3. libxml2 依前 4 個位元組 `3C 00 3F 00` 自動判定為 UTF-16LE，照常解析 DOCTYPE。
4. 本機驗證（Ubuntu libxml2 2.9.14，與 bookworm 同為上游 2.9.14）：
   - regex 結果 `false`，`xmllint --debugent` 列出內部實體 → DTD 已被處理。
   - 改用 ASCII 的外部實體 `<!ENTITY b SYSTEM "file:///…/ext.txt">`，搭配 `--nonet --schema saml-schema-protocol-2.0.xsd` 跑 strace，看到 `openat(".../ext.txt")`。也就是說沒有 `--noent` 時，外部 parsed entity **仍會被開啟讀取**；schema 驗證接著以 "entity reference … not supported" 失敗。

**前提**：SAML server 有啟動。`server.ts:50` 只要有設定 `SAML_ISSUER` **或** `OIDC_ISSUER` 就會啟動。另外至少要有一個 `enabled`、`type=SAML`、具簽章憑證的應用 slug：DB 中的應用（`saml.ts:130-145`），或 `SAML_SP_JSON`。slug 可從應用目錄或 `/metadata/<slug>` 推得。

**可達路徑**：網際網路 → Cloudflare Tunnel → Traefik `saml` router（`deploy/nas/routes.yaml:36-40`、`deploy/k8s/render.mjs:318-323`：`PathPrefix(/sso/)`）→ `:3003` → `GET /sso/<slug>?SAMLRequest=<deflate(UTF-16LE XML)>&SigAlg=x&Signature=x`。**不需要 session，也不需要有效簽章。**

**影響**
- 內部實體擴張（billion laughs）：libxml2 2.9.x 有實體放大偵測，加上 3 秒逾時，屬有界的 CPU／記憶體 DoS。
- 外部實體 `file://`：以 `node` 使用者身分開啟容器內任意可讀檔案，例如 `/proc/self/environ`。xmllint 的 stdout 與 stderr 都被丟棄（`stdio: ["pipe","ignore","ignore"]`），HTTP 回應一律是同一個 400 頁面，`--nonet` 擋住 http/ftp 外帶，因此**目前沒有資料外洩通道**。殘餘風險：
  - 開啟 FIFO 或 `/dev/stdin` 之類會阻塞的路徑，可把每個請求的 3 秒逾時用滿。
  - 讀大檔的時間差可當成檔案存在與否的弱 oracle。
- 主要風險是**攻擊面**：任何 libxml2 DTD／實體／編碼轉換的記憶體安全 bug 都可由未驗證輸入觸發。若被利用，xmllint 子程序會帶著全部秘密（見 F2）。

**既有控制**：64 KiB 上限、`--nonet`、3 秒逾時、非 root（`USER node`）、`capabilities: drop ALL`、`allowPrivilegeEscalation: false`、輸出全部丟棄。

**建議修法**
1. 在 xmllint 與 samlify 之前**先驗簽章**：redirect binding 的簽章是對 octet string 簽的，不需要解析 XML。可用 Node `crypto.verify` 搭配 SP metadata 的憑證驗 `octetString`，失敗就直接 400；通過後才做 inflate 與 schema 驗證。這會把 (c)「未驗證外部使用者」降為「持有 SP 私鑰者」。
2. 編碼白名單：inflate 後的 Buffer 必須是有效 UTF-8，不能有 NUL、BOM，也不能有 `encoding=` 宣告指向非 UTF-8。可直接 `if (buf.includes(0) || buf[0] === 0xFE || buf[0] === 0xFF) reject`，並用 `new TextDecoder("utf-8", { fatal: true })` 解碼。
3. xmllint 參數加上 `--nonet --nocatalogs --noent` 不夠，正確做法是禁止 DTD。2.9.14 沒有 `--nodtd` 選項，因此在送出前用 Buffer 層級拒絕 `<!`（CDATA／註解以外），或直接改用不支援 DTD 的解析流程。
4. `validateSamlXml` 改收 Buffer 並在同一份位元組上檢查，不要在 string 與 Buffer 之間來回轉換。

**Regression test**（`apps/api/test/saml.test.ts`）
- 以 UTF-16LE 編碼帶 `<!DOCTYPE … [<!ENTITY …>]>` 的 AuthnRequest 呼叫 `GET /sso/<slug>`，預期 400，且 `child_process.spawn` 被呼叫 0 次（mock 或 spy）。
- 以 UTF-8 BOM、UTF-16BE、含 `\0` 的 payload 分別測試，預期 400、不 spawn。
- 簽章無效的請求不得 spawn xmllint（對應建議 1）。

## F2　xmllint／openssl 子程序繼承全部環境變數

- **嚴重度**：中（放大器）。**可信度**：高。**分類**：程式碼已確認。
- **file:line**
  - `apps/api/src/idp/saml-validator.ts:16-19`：`spawn` 沒有傳 `env`。
  - `apps/api/src/features/application-sso/settings.ts:173-183`：同樣沒有傳 `env`。
  - 秘密以環境變數注入：`apps/api/src/lib/config.ts:211`（`readConfig(process.env)`）；`deploy/k8s/render.mjs:388`（`envFrom: portal-runtime` secret）、`:435`（`DATABASE_URL` 等）。
- **前提**：F1 的入口加上一個 libxml2 RCE（目前未知）；或 F1 的外部實體讀到 `/proc/self/environ`，但目前沒有外帶通道。
- **影響**：xmllint 程序的環境裡有 `DATABASE_URL`、`SAML_PRIVATE_KEY_PEM`、`MFA_ENCRYPTION_KEY`、S3 金鑰等全部秘密。
- **既有控制**：無。
- **建議修法**：`spawn("xmllint", args, { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, … })`；openssl 同樣處理。中長期可把 SAML 驗證移到獨立、無秘密、無網路的 sidecar 或 worker。
- **Regression test**：spy `child_process.spawn`，斷言 `options.env` 存在，且不含 `DATABASE_URL`、`SAML_PRIVATE_KEY_PEM` 等 key。

## F3　SAML 端點無速率／並行上限，每個請求 spawn 一個程序

- **嚴重度**：中（DoS）。**可信度**：高。**分類**：程式碼已確認；邊緣 WAF／限流屬正式設定待查。
- **file:line**
  - `apps/api/src/idp/saml.ts:194-264`：整個 handler 沒有速率限制，在 `validateRequest`（`:230`）之前也沒有任何驗證。
  - `saml-validator.ts:20`：3 秒逾時，沒有全域 semaphore。
  - `deploy/nas/routes.yaml:36-40`：middleware 只有 `tunnel-only, https-origin`，沒有 rateLimit／inFlightReq。
- **影響**：大量並行請求會 fork 大量 xmllint，吃掉 PID、記憶體（k8s api 容器上限 1Gi，`render.mjs:396`）與 CPU，連帶拖垮同程序的 Portal API、OIDC 與 SAML。
- **既有控制**：URL 長度上限 20000（`:224`）、Node 預設 header 上限約 16 KiB、64 KiB 輸入上限、3 秒逾時。
- **建議修法**：全域並行上限（例如同時最多 4 個 xmllint，超過回 503 並帶 `Retry-After`）、每 IP 限流（Traefik `rateLimit`／`inFlightReq` middleware，或 Cloudflare rule），並搭配 F1 的「先驗簽章」。
- **Regression test**：同時發 N 個無效簽章請求，斷言 spawn 次數等於 0（簽章先驗），或不超過 semaphore 上限。

## F4　Portal 預檢與 samlify 的 SAMLRequest 解碼不一致

- **嚴重度**：低。**可信度**：中。**分類**：差異已由程式碼與本機行為確認；實際利用未驗證。
- **file:line**
  - `saml.ts:165`：`Buffer.from(query.SAMLRequest, "base64")`。`query` 來自 `URLSearchParams`（`:77`），已經百分比解碼過一次。
  - samlify `flow.js:119`：`inflateString(decodeURIComponent(content))`，會**再解碼一次**；`utility.js:174-176` 的 `inflateRawSync` **沒有** `maxOutputLength`。
- **本機驗證**：Node 的 base64 解碼器會跳過 `%`，`Buffer.from("Q%55JD","base64")` 得到 `43 9e 49`，但 `decodeURIComponent` 之後得到 `"QUJD"`，解出 `41 42 43`。兩邊確實會解出不同的位元組。
- **影響**：理論上可以讓 Portal 檢查「一份小而乾淨的 deflate 串流」，samlify 卻 inflate 另一份。不過：
  - xml 最終仍要經過 `validateSamlXml` 的 64 KiB 上限與同一個 regex（`saml-validator.ts:13`）。
  - samlify 端沒有上限的 inflate 受 URL 長度約束（壓縮後約 15 KiB，deflate 最大壓縮比約 1:1032，最多約 15 MB），屬有界的記憶體放大。
  - DTD 繞過用 F1 的 UTF-16 方法更簡單，F4 不會增加新能力。
- **建議修法**：Portal 預檢後，自己傳 inflate 好、檢查過的同一份資料，或拒絕 `SAMLRequest`（解碼後）含 `%` 或任何非 base64 字元（`/^[A-Za-z0-9+/=]+$/`）。
- **Regression test**：`SAMLRequest` 解碼後含 `%`、空白或非 base64 字元時，預期 400 且不呼叫 `parseLoginRequest`。

## F5　收信 HTML 轉文字的二次方 regex（外部寄件人可觸發的 event loop DoS）

- **嚴重度**：中（可用性）。**可信度**：高（本機量測）。**分類**：程式碼已確認；Email Routing 是否 catch-all 屬正式設定待查。
- **file:line**：
  - `apps/api/src/features/mailbox/storage.ts:30-34`：`.slice(0, 500_000).replace(/<!--[\s\S]*?-->/g,"")` 與 `.replace(/<head\b[\s\S]*?<\/head>/gi,"")`。
  - 呼叫點：`:133`（`readable()`，在 `text` 為空時使用）、`:237`（`ingestMail`）、`:158`（開信時重建）。
- **本機量測**：25k 字元 90ms、50k 352ms、100k 1386ms，呈二次方增長。外推到 500k 字元約 30 秒以上，期間是同步阻塞。
- **可達路徑**：任何外部寄件人 → Cloudflare Email Routing → `apps/inbound-mail/worker.ts:187`（POST `/mail/ingest`，以 Bearer 驗證，但內容完全由寄件人決定）→ API `mailbox/routes.ts:201` → `ingestMail` → `readable()`。只要寄一封只有 HTML、包含大量 `<!--` 而沒有 `-->` 的信即可觸發（最大 25 MiB）。
- **影響**：API 程序的 event loop 阻塞數十秒。同一程序也跑 OIDC（`:3002`）與 SAML（`:3003`），見 `server.ts:44-57`，所以登入全面停擺。Worker 重試或連寄多封可以延長停擺時間。
- **既有控制**：500k 字元截斷、25 MiB 上限、需要可投遞的收件地址（未知地址會進隔離匣，仍會被解析）。
- **建議修法**：把 regex 換成線性的 `indexOf` 掃描（找 `<!--` 後再 `indexOf("-->")`，找不到就截斷到結尾）。或直接用 `htmlText(sanitized DOM.textContent)`。另外，把 MIME 解析與 DOMPurify 移到 worker thread，並設時間上限。
- **Regression test**：`htmlText("<!--".repeat(125_000))` 與 `htmlText("<head".repeat(100_000))` 各應在 100ms 內完成。

## F6　libxml2（Debian bookworm `libxml2-utils`）CVE 狀態

- **嚴重度**：待確認。**可信度**：低。**分類**：依賴版本受影響、入口待驗證。
- **file:line**：`Dockerfile:17-18`：`FROM node:24.20.0-bookworm-slim`，加上 `apt-get install libxml2-utils`。沒有固定版本，實際版本取決於建置時的 bookworm 套件庫。上游版本應為 2.9.14（bookworm 系列，`2.9.14+dfsg-1.3~deb12u*`），**未能連線 Debian tracker 確認**。
- **可達性分析**（不只比對版本號）：
  - (b) 入口確實存在：未驗證的 XML 會進 `xmllint --schema`，並可帶 DTD（F1）。
  - 已知的 libxml2 XSD 驗證類 CVE（如 CVE-2024-56171、CVE-2025-32414/32415）集中在 `xmlSchemaIDCFillNodeTables` 等 identity-constraint 路徑。本 repo 所用的 schema（`@authenio/samlify-validate-with-xmllint/schemas/*.xsd`）經 grep **沒有** `xs:key`、`xs:keyref`、`xs:unique`，因此這類路徑很可能不可達（未實測）。
  - Schematron 類 CVE（如 CVE-2025-49794/49796）：未使用 `--schematron`，不可達。
  - DTD 驗證類（如 CVE-2025-24928，需要 `--valid`）：未使用 `--valid`，可達性低。不過 F1 讓 DTD 解析本身可達，解析器與實體相關的 bug 仍然有效。
  - 以上 CVE 編號與受影響範圍憑記憶列出，**未經官方 tracker 驗證**，需人工到 security-tracker.debian.org／libxml2 GitLab 核對。
- **建議修法**：修 F1（先驗簽章、拒絕 DTD 與非 UTF-8）後，此項的 (c) 就會消失。另外，建置時固定 `libxml2-utils` 版本，或在 CI 跑 image 掃描（Trivy／Grype），每週重建映像。
- **Regression test**：CI image scan gate；在映像中斷言 `xmllint --version` 不低於已修補版本。

## F7　application-sso OpenSSL 呼叫

- **分類**：已排除（無命令注入）。**嚴重度**：資訊。**可信度**：高。
- **file:line**：`apps/api/src/features/application-sso/settings.ts:164-205`。
  - 使用 `spawn("sh", ["-c", '<固定字串>', "saml-signing", "/CN=HsuLab SAML ${slug}"])`。動態值只作為位置參數 `$1`，腳本中以 `"$1"` 加引號引用，**不會**被 shell 再解析。
  - 私鑰由 stdin 傳入（`:203`），不出現在 argv，也不寫成暫存檔，**沒有 temp file**。
  - 5 秒逾時（`:185`），stdout 上限 16 KiB（`:189`）。
- **輸入來源**：`app.slug`。建立時受 `createAppSchema` 的 `/^[a-z][a-z0-9-]{2,63}$/` 限制（`apps/api/src/http/contracts.ts:209-212`），所以無法注入 `/` 來改變 `-subj` 的 RDN。呼叫者是 `prepareSettings`（`:244`），member 可建立自己的 SAML 應用（REQUIREMENTS:119），因此不限 admin，但輸入已經受限。
- **小瑕疵**：
  - 這裡用的是 `sh -c` 而非 execFile。目前安全，但只要未來把值內插進腳本字串就會變成注入點，建議改成註解中提過的 pipe 方案，或用 `openssl` 的 `-key` 搭配 `/dev/fd/3`。
  - `child.kill()` 只殺 `sh`，`cat` 與 `openssl` 可能成為孤兒程序。
  - 同 F2，環境變數全部被繼承。
- **Regression test**：對 slug 為 `a"$(id)`、`a/b` 的建立請求，預期 400（schema 拒絕）；spy spawn，斷言 argv[2] 等於固定字串。

## F8　sharp／應用圖示（含 CVE-2026-96889）

- **分類**：已排除。**可信度**：高。
- **版本**：`bun.lock:1264` 為 `sharp@0.35.5`，`@img/sharp-libvips-* 1.3.4`。npm advisory API 確認 **GHSA-wq5f-xc86-pv6w「sharp: Vulnerability in librsvg dependency CVE-2026-96889」受影響範圍 `<0.35.5`**，公告存在，且 0.35.5 已修補。其他 sharp 公告（`<0.35.4` libheif、`<0.35.0` libvips）也都不影響 0.35.5。
  - 註：`miniflare` 宣告需要 `sharp 0.35.4`（`bun.lock:1088`），但 lock 內只有 0.35.5 一個 sharp 項目。那是 dev 工具（wrangler），不在執行路徑上。
- **可達性**：`apps/api/src/features/application-icons/storage.ts:23-29` 先檢查 magic bytes（只接受 PNG／JPEG／RIFF-WEBP）才呼叫 sharp，所以 SVG 永遠不會進到 libvips 的 svgload／librsvg。`:31` 設了 `failOn: "warning"` 與 `limitInputPixels: 16_000_000`，`:48` 有 5 秒 timeout，`:42-45` 拒絕動畫。上傳需要 session 與 `canUseLabServices`，並受 app 存取、單程序單一上傳、每人 5 次／全站 20 次每分鐘的限制（`routes.ts:110-146`）。`app.ts:78-93` 的 bodyLimit 為 2 MiB。
- **SVG 提供**：圖示 GET 回應是 `image/webp`，帶 `nosniff`（`routes.ts:68-70`），而且內容是重新編碼過的 WebP，不存在 stored SVG XSS。
- **小瑕疵**：`storage.ts:36` APNG 掃描的 chunk 長度直接取自檔案，但有 `offset + 12 <= length` 保護，不會越界。

## F9　收信 HTML 呈現

- **分類**：已排除 RCE／XSS；有一個低風險的縱深問題。
- **file:line**
  - `apps/api/src/features/mailbox/mail-html.ts:38-117`：DOMPurify 3.4.17 搭配 jsdom 30.1.1（`new JSDOM("")`，預設不執行 script、不載入資源）。`FORBID_TAGS` 含 script、iframe、svg、math、form、meta、base 等，`ALLOW_DATA_ATTR: false`，連結只允許 https、mailto、tel，圖片只允許 `data:image/(png|gif|jpeg|webp)`。
  - `apps/dashboard/src/features/mailbox/components/mail-html-frame.tsx:7-8,54-60`：`<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox">`，**不含 allow-scripts**，`srcDoc` 內有 meta CSP `default-src 'none'; img-src data:; …`。
  - 附件與原始信下載（`mailbox/routes.ts:419-430`）：`application/octet-stream`、`attachment`、`nosniff`、`CSP: default-src 'none'; sandbox`。檔名已移除控制字元與 `/`、`\`（`storage.ts:221`），而且只當 S3 key 的 metadata 使用，key 是 UUID（`:215`），沒有路徑穿越。
- **低風險問題**：`cssLoads` regex（`mail-html.ts:20,27`）無法辨識 CSS escape，例如 `\75 rl(`，會漏掉遠端載入。iframe CSP `img-src data:` 擋得住，所以只是第一層失效、第二層仍有效。如果未來移除 iframe CSP，就會變成追蹤像素問題。
  - `allow-same-origin` 但沒有 `allow-scripts`：沒有 script 可以執行，可接受。
- **建議修法**：CSS 改用解析器處理（例如先移除 CSS escape 再比對，或直接用 allowlist 的 property）。另外加測試確保 iframe CSP 字串不被移除。
- **Regression test**：`sanitizeMailHtml('<p style="background:\\75 rl(https://x/y)">')` 輸出不得含 `https://x`。另以快照測試檢查 `frameDocument` 內含 `img-src data:`，且 sandbox 不含 `allow-scripts`。

## F10　SSRF

- **web push**：`apps/api/src/features/notifications/web-push.ts:68-87` 的 `isPushEndpoint` 是 host allowlist（fcm、mozilla、apple、windows），要求 https、不能帶帳密、不能指定 port，在 `preferences.ts:145` 強制檢查。已排除。
- **外部 fetch 目的地全部來自部署設定**，不受使用者控制：Mail Worker（`status-routes.ts:84`、`lib/mail.ts:69`）、Mailbox Worker（`mailbox/routes.ts:174`）、Prometheus（`service-status/prometheus.ts:84`）、供應商（`inventory/providers.ts:51-57`）、NAS DSM（`nas/dsm.ts:24`）。大多設了 `redirect: "error"`，`lib/config.ts:222-301` 會驗證 origin。已排除。
- **gateway upstream**：member 可設定自己路由的 upstream host 與 port（`app-routes/contracts.ts:8-16`），讓 Traefik 反向代理過去。限制有 admin 核准的 CIDR、硬封鎖清單與 `configProblems`／`targetProblem`（`gateway-config.ts:244-271`），rule prefix 受 `RULE_PREFIX` regex 限制（`:181`），無法注入反引號或 Traefik rule。**正式設定待查**：核准的 CIDR 是否涵蓋 NAS DSM、DB、Prometheus 等內部管理服務，以及 `allowAnyUpstream` 是否為 false。
- **SAML／OIDC**：samlify 不抓遠端 metadata；SP metadata 由 member 貼上（`settings.ts:83-130`，xmldom 0.8.15，不解析外部實體）。已排除。

## F11　其他 sink（已排除）

- `child_process` 在執行階段只有 F1 與 F7 兩處，其餘都在 `deploy/*.mjs` 運維腳本與測試裡。
- 沒有 `eval`、`new Function`、`vm`，也沒有以變數做動態 `import()`／`require`。
- 沒有樣板引擎。`idp/pages.ts` 是手寫 HTML，本次未逐行審查跳脫，建議另案確認 `appName` 有經過 escape。
- 沒有 `$queryRawUnsafe`、`$executeRawUnsafe`、`Prisma.raw` 用在執行階段，只有測試 `route-sso-link.integration.ts:225` 使用 `$executeRawUnsafe` 跑固定 migration。執行階段的 `$queryRaw` 都是 tagged template（例如 `saml.ts:316`、`application-icons/routes.ts:132-135`）。
- 檔案寫入：`gateway-agent.ts:157-163` 的路徑來自 `GATEWAY_STATE_DIR` 等設定，`inventory/worker.ts:23` 的 heartbeat 路徑來自設定，都不受使用者控制。
- 沒有解壓縮 zip/tar；`inflateRawSync` 只見於 SAML（見 F4）。
- 反序列化與 prototype pollution：只有 `JSON.parse` 搭配 zod；`Object.assign` 只用在內部物件（`nas/sync.ts:133,281`）。
- ReDoS：除 F5 之外，`cssLoads` 等 regex 的 alternation 互斥，經人工分析接近線性。`TOKEN_HEADER`、`RULE_PREFIX` 是錨定的簡單字元類別。
- 上傳與 body 上限：`app.ts:74-93`，一般 16 KiB、圖示 2 MiB、收信 25 MiB；SAML server 是 node:http，URL 上限約 16 KiB（`:224` 另限 20000 字元）。

## F12　依賴公告比對

- lock 內版本：samlify 2.13.1、xml-crypto 6.3.2、@xmldom/xmldom 0.8.15、xpath 0.0.32/0.0.33/0.0.34、@authenio/xml-encryption 2.0.2、node-rsa 1.1.1、jose 6.1.3、oidc-provider 9.12.2、koa 3.2.1、sharp 0.35.5、postal-mime 4.2.0（resend 內另有 2.7.6）、dompurify 3.4.17、jsdom 30.1.1、hono 4.13.16、@hono/node-server 2.1.6、nodemailer ^10.3.1、web-push 3.6.7、@simplewebauthn/server 14.0.3。**沒有** node-forge 與 fast-xml-parser。
- 把 `bun.lock` 的 659 個套件（含多版本）送 npm bulk advisory API，結果為 `{}`，表示**沒有任何已知公告命中**。正向對照確認 samlify `<2.13.0`（GHSA-34r5-q4jw-r36m XML injection）、`<2.10.0`（GHSA-r683-v43c-6xqv SSW）、xml-crypto `<6.0.1`、xmldom `<=0.8.14` 的多項公告，現用版本都已在修補版之後。
- 本機沒有 node_modules，未執行 `bun audit`；bulk API 是同一資料源。
- 注意：沒有 npm 公告不代表沒有問題。OS 層的 libxml2（F6）與 sharp 預編譯 libvips 內的 C 函式庫，要靠 image 掃描補足。

## F13　執行映像包含 devDependencies

- `Dockerfile:9` 的 `bun install --frozen-lockfile` 沒有加 `--production`，`:21` 把整個 `node_modules` 複製進 api 映像，因此 wrangler、miniflare、workerd、prisma CLI、oxlint 等都在正式映像裡。目前沒有可達入口（**已排除可達性**），但擴大了攻擊面與掃描雜訊。
- **建議**：另開一個 `bun install --production` 階段，或在 build 後 prune。

## F14　dashboard 沒有 CSP（NAS 路徑）

- `deploy/dashboard.conf` 沒有任何安全標頭。k8s 路徑由 sidecar 補上 `base-uri`、`object-src`、`frame-ancestors`，完整 CSP 仍是 report-only（`deploy/k8s/README.md:45`、`render.mjs:276-278`）。NAS compose 路徑是否也有前置標頭，屬**正式設定待查**。這與 RCE 無關，但 dashboard 是讀信的 origin，沒有 CSP 會讓第一層 sanitizer 失效時的後果變大。

---

## 優先修補順序

1. **F1＋F3＋F2**：SAML redirect 先驗 octet-string 簽章，再做任何 XML 解析；拒絕非 UTF-8、NUL、BOM、`<!`；限制 xmllint 並行數；子程序 `env` 最小化。
2. **F5**：把收信 regex 換成線性實作，MIME 解析與 sanitize 移到 worker thread 並設時間上限。
3. **F6**：取得 bookworm libxml2 實際版本與 CVE 狀態（需允許 security-tracker.debian.org，或在 CI 跑 Trivy）；固定版本並定期重建。
4. **F4、F13、F14、F9** 依序處理。
