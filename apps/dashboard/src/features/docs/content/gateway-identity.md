---
id: gateway-identity
title: 閘道身分標頭
category: apps
summary: 自架服務如何得知訪客是誰，並驗證這份身分確實來自 HsuLab 閘道。
audience: [owner]
routes: [/services/apps]
related: [access-protection, tokens]
keywords: [X-HsuLab-Identity, JWS, JWT, JWKS, ES256, X-Auth-Request, claims, 應用整合, whoami]
---

## 快速理解

**是什麼**：自架服務前面的入口確認訪客身分後，會在請求加上 `X-HsuLab-Identity` 標頭：一份由 HsuLab 簽章、60 秒內有效的身分證明。服務讀它就知道「這是誰、有哪些角色」，不必自己做登入。

**什麼時候用**：服務想顯示使用者名稱、依角色開放功能，或要知道請求是哪個權杖送來的。

**會發生什麼**：每個需要登入或權杖的請求都帶這份身分；公開路徑不帶。訪客自己送來的同名標頭一律被入口移除。服務只要用 HsuLab 公開的金鑰驗證簽章，再使用裡面的資料。

::gateway-flow

> [!WARN] 先驗證簽章，再相信身分。`X-Auth-Request-*` 明文標頭沒有簽章；服務若能被其他途徑連到，這些標頭可以被偽造。

## 技術細節

### 運作方式 {#how-it-works}

Traefik 收到請求後，先問同一台主機上的閘道 agent。agent 只查記憶體中的存取狀態，不呼叫 Portal；允許時回傳身分標頭與簽章，Traefik 移除訪客自帶的版本後轉給你的服務。拒絕時回到 Portal 登入、401 或 403。

簽章金鑰由 Portal 產生並定期輪替，私鑰以只有 agent 能解開的方式送達。同一個登入在同一條路由上的簽章會重複使用到剩 30 秒為止，所以每個請求的額外成本只是一次記憶體查詢。

公開金鑰組（JWKS，可快取 5 分鐘）：

```text title="公開金鑰組"
https://portal.hsulab.net/.well-known/hsulab-gateway-keys.json
```

### 收到的標頭 {#headers}

| 標頭                                | 內容                                                  | 何時出現             |
| ----------------------------------- | ----------------------------------------------------- | -------------------- |
| `X-HsuLab-Identity`                 | ES256 簽章的 compact JWS，見下方 claims               | 登入或權杖通過的請求 |
| `X-Auth-Request-User`               | 與 `sub` 相同：成員是帳號 ID，外部人員是 `external:…` | 有身分時             |
| `X-Auth-Request-Preferred-Username` | 使用者名稱                                            | 有身分時             |
| `X-Auth-Request-Email`              | Email                                                 | 有身分時             |
| `X-Auth-Request-Name`               | 顯示名稱，UTF-8 再 percent-encode                     | 有身分時             |
| `X-Auth-Request-Groups`             | Portal 角色，逗號分隔（例如 `member,website:admin`）  | 有角色時             |
| `X-Auth-Request-Kind`               | `member` 或 `external`                                | 有身分時             |
| `X-HsuLab-Token-Id`                 | 存取權杖 ID                                           | 以權杖通過的請求     |

HTTP 標頭只能可靠傳送 ASCII，所以顯示名稱以 percent-encoding 傳送；簽章裡的 `name` 是一般 UTF-8 字串。入口不轉送 `Authorization` 裡的 `hsl_` 權杖與入口的 cookie；應用自己的 cookie 與其他 `Authorization` 照常保留。

### 驗證簽章 {#verify}

1. 讀取 `X-HsuLab-Identity`。沒有就當作未登入。
2. 解析 JWS 標頭：`alg` 必須是 `ES256`，`kid` 指向金鑰組裡的金鑰。不接受其他演算法，包括 `none`。
3. 取得金鑰組並快取；遇到不認得的 `kid` 時重新取得一次（加上節流，例如每 10–30 秒最多一次）。
4. 以 P-256 公鑰驗證簽章（64 bytes 的 r‖s）。
5. 檢查 `iss` 是 `https://portal.hsulab.net`、`aud` 是**你自己的路由網址**（設定值，不要取自請求的 Host）、`exp` 未過，容許約 5 秒時鐘誤差。
6. 通過後才使用 claims。`roles` 是 Portal 角色；應用自己的資料與欄位權限仍由應用決定。

### Claims {#claims}

| Claim                | 型別                    | 說明                                                                      |
| -------------------- | ----------------------- | ------------------------------------------------------------------------- |
| `iss`                | string                  | `https://portal.hsulab.net`                                               |
| `aud`                | string                  | 路由網址，例如 `example.apps.hsulab.net`；只對這個應用有效                |
| `kind`               | `member` \| `external`  | HsuLab 成員，或用 Email 登入的外部人員。請先檢查這個值                    |
| `sub`                | string                  | 成員：帳號 ID。外部人員：`external:` 加 26 字，每個應用不同。服務權杖沒有 |
| `email_verified`     | `true`                  | 只在外部人員：信箱已用驗證碼或登入連結證明                                |
| `sid`                | string                  | 這次瀏覽器登入的 ID；權杖請求沒有                                         |
| `preferred_username` | string                  | 使用者名稱；外部人員沒有                                                  |
| `email`              | string                  | Email                                                                     |
| `name`               | string                  | 顯示名稱。外部人員的名字是自己填的，未經驗證                              |
| `roles`              | string[]                | 簽發當下的 Portal 角色；外部人員沒有                                      |
| `token_id`           | string                  | 存取權杖 ID，只在以權杖存取時出現                                         |
| `token_kind`         | `personal` \| `service` | 個人權杖（`sub` 為擁有者）或服務權杖（沒有 `sub`）                        |
| `iat`、`exp`         | number                  | 簽發與到期時間（Unix 秒），`exp = iat + 60`                               |
| `jti`                | string                  | 這份簽章的 ID。簽章會在有效期內重用，不能當單一請求的 ID 或防重放依據     |

JWS 標頭為 `{"alg":"ES256","kid":"…","typ":"JWT"}`；`kid` 是金鑰的 RFC 7638 thumbprint。

### 程式碼範例 {#examples}

每個範例都是可直接執行的最小服務，Portal 的測試會用本機產生的金鑰組實際執行它們。環境變數 `APP_HOST` 是你的路由網址。

::gateway-samples

### 應用的登入連結 {#login-links}

每個路由網址底下都有這些路徑，由入口直接回答，不會轉給應用：

| 路徑                                | 用途                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `GET /_hsulab/login?return=/path`   | 「登入」連結，免登入的應用也能用；登入後回到 `return`（只接受站內相對路徑） |
| `GET /_hsulab/login?…&prompt=none`  | 不顯示任何頁面：已登入就帶身分回來，否則回到 `return?hsulab_login=none`     |
| `POST /_hsulab/logout?return=/path` | 登出這個應用（只接受同站表單或 `fetch`）                                    |
| `GET /_hsulab/me`                   | 目前登入的人，或 `{signedIn:false, login}`；不快取、不開放 CORS             |

### 金鑰輪替 {#rotation}

- 金鑰每 30 天自動輪替。新金鑰先出現在金鑰組中，10 分鐘後入口才開始用它簽章；舊金鑰在新金鑰啟用後仍公開 24 小時。
- 疑似外洩時管理員會緊急輪替：立即換新，並把舊金鑰從金鑰組移除。請務必實作「未知 `kid` 時重新取得」。
- 不要把公鑰寫死在程式或設定檔中。

### 安全須知 {#security}

- **檢查 `aud`**：每份簽章只對一條路由有效。不檢查的話，另一個應用收到的簽章可以拿來冒用你的應用。
- **固定演算法**：只接受 `ES256`。
- **不要直接對外開放服務**：只接受入口（Traefik）的連線，例如以防火牆或 Kubernetes NetworkPolicy 限制來源。
- **權杖請求**：服務權杖沒有帳號（沒有 `sub`），由應用決定它能做什麼；權杖本身不會轉給應用。
- **權限即時性**：角色變更約一秒內反映到入口，但已簽出的簽章最長 60 秒內仍帶舊角色。高風險操作請在應用內另行確認。

### 範例應用 {#demo}

[example.apps.hsulab.net](https://example.apps.hsulab.net/)（whoami）顯示入口轉給它的身分、簽章驗證結果與原因、解碼後的 claims 及收到的身分標頭，並提供 `GET /api/whoami`。原始碼在 Portal repo 的 `examples/whoami/`。

### 疑難排解 {#troubleshooting}

| 症狀                     | 原因與處理                                                                |
| ------------------------ | ------------------------------------------------------------------------- |
| 沒有 `X-HsuLab-Identity` | 路徑是公開的；或請求沒有經過入口                                          |
| `aud` 不符               | `APP_HOST` 設成別的網址，或同一個服務掛在多條路由下（每條路由各自設定）   |
| 簽章不符                 | 標頭被中間代理改寫或截斷，或用錯金鑰組網址                                |
| 未知 `kid`               | 金鑰剛緊急輪替；讓程式在未知 `kid` 時重新取得金鑰組                       |
| 已過期                   | 伺服器時鐘偏差；檢查 NTP，或給約 5 秒容許誤差                             |
| 名稱是 `%E8%A8%B1…`      | `X-Auth-Request-Name` 是 percent-encoded，需要解碼；或改讀簽章裡的 `name` |
