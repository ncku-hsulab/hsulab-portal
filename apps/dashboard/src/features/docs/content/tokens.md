---
id: tokens
title: 兩種權杖
category: apps
summary: API 權杖呼叫 Portal；路由存取權杖讓工具通過入口使用自架服務。
audience: [member, owner]
routes: [/security/tokens, /admin/tokens]
related: [access-protection, gateway-identity, cli]
keywords: [token, API, hsp_, hsl_, Bearer, 存取權杖, 服務權杖, 個人權杖, scope]
preview: true
---

## 快速理解

權杖讓腳本與工具在沒有瀏覽器的情況下使用 HsuLab。有兩種，用途不同，不能互換：

| 權杖             | 開頭   | 用來                                                       |
| ---------------- | ------ | ---------------------------------------------------------- |
| **API 權杖**     | `hsp_` | 以你的身分呼叫 Portal 的 API，例如讀取應用、寄送通知       |
| **路由存取權杖** | `hsl_` | 讓工具通過入口，使用某個自架服務（例如呼叫你架的模型 API） |

::token-kinds

**什麼時候用**：要寫腳本管理 Portal 上的東西，用 API 權杖；要讓程式呼叫某個需要登入的自架服務，用路由存取權杖。

> API 權杖已核准設計、正在開發，尚未推出。目前在 **帳號安全 › 存取權杖** 建立的是路由存取權杖。

## 技術細節

### 路由存取權杖 {#route-tokens}

- **個人權杖**：在 **帳號安全 › 存取權杖** 建立，代表你本人。只能選有「登入或權杖」或「只限權杖」[路徑規則](doc:access-protection#rules)、而且你能開啟的自架服務。期限 30 天、90 天（預設）、1 年或永不過期。
- **服務權杖**：代表一個程式，不屬於任何人。由自架服務的負責人在應用的 **存取 › 服務權杖** 建立（期限 90 天、1 年或永不過期），或由管理員在管理主控台建立。
- 權杖到期前 7 天會通知你。輪替時，舊權杖可以再用一段時間（預設 1 小時，最多 24 小時），讓你有時間更新程式。
- 建立權杖需要最近驗證過身分；完整的權杖只在建立時顯示一次。

使用方式：放在 `Authorization` 標頭，或該服務設定的自訂標頭：

```sh title="curl"
curl https://名稱.apps.hsulab.net/api/… -H "Authorization: Bearer hsl_…"
```

入口驗證後會**拿掉權杖**，改附上身分給服務：`X-HsuLab-Token-Id`，以及簽章裡的 `token_id` 與 `token_kind`。服務權杖沒有 `sub`。見 [閘道身分標頭](doc:gateway-identity#claims)。

### API 權杖（尚未推出） {#api-tokens}

以下是已核准的設計，推出時可能微調：

- 以建立者的身分呼叫 Portal API（`/api/v1/…`），只能使用建立時勾選的範圍，例如 `apps:read`、`apps:write`、`notifications:write`、`status:read`。
- 一定有期限：1 到 365 天，預設 90 天。每人最多 20 把有效的權杖。
- **永遠不帶管理員權限**，也不算「最近驗證過身分」：需要再驗證的操作，用權杖做不到。
- 呼叫範圍外的 API 會得到 403 `insufficient_scope`；不開放給權杖的 API 得到 403 `api_token_not_allowed`。
- 自動化帳號不能建立 API 權杖。

### 怎麼選 {#compare}

| 情境                             | 用哪一種                                  |
| -------------------------------- | ----------------------------------------- |
| 腳本要列出或修改我的應用         | API 權杖                                  |
| CI 要呼叫我架的模型 API          | 路由存取權杖（服務權杖）                  |
| 我自己用 curl 測試需要登入的服務 | 路由存取權杖（個人權杖）                  |
| 在終端機管理 HsuLab              | 不需要權杖：用 [hsulab CLI](doc:cli) 登入 |

> [!WARN] 權杖等同密碼：不要寫進程式碼或提交到 Git，放在環境變數或密碼管理工具。外洩時立刻撤銷。
