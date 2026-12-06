---
id: tokens
title: 兩種權杖
category: apps
summary: API 權杖呼叫 Portal；路由存取權杖讓程式通過入口使用自架服務。
audience: [member, owner]
routes: [/security/tokens, /admin/tokens]
related: [access-protection, gateway-identity, cli]
keywords: [token, API, hsp_, hsl_, Bearer, 權杖, 存取權杖, 路由存取權杖, 服務權杖, 個人權杖, scope]
---

## 快速理解

權杖讓腳本與程式不用瀏覽器也能使用 HsuLab。兩種用途不同，不能互換：

| 權杖             | 開頭   | 用來                                                 |
| ---------------- | ------ | ---------------------------------------------------- |
| **API 權杖**     | `hsp_` | 以你的身分呼叫 Portal API，例如列出應用、寄通知      |
| **路由存取權杖** | `hsl_` | 讓程式通過入口，呼叫某個自架服務，例如你架的模型 API |

::token-kinds

1. 到 **帳號安全 › 權杖**，按 **新增**。
2. 選要給什麼用，填名稱與期限。
3. 複製權杖。**它只顯示這一次**，關掉就看不到了。

> [!WARN] 權杖等同密碼：不要寫進程式碼或提交到 Git，放在環境變數或密碼管理工具。外洩時立刻 **撤銷**，撤銷後馬上失效。

## 技術細節

### 怎麼選 {#compare}

| 情境                             | 用哪一種                                  |
| -------------------------------- | ----------------------------------------- |
| 腳本要列出或修改我的應用         | API 權杖                                  |
| CI 要呼叫我架的模型 API          | 路由存取權杖（服務權杖）                  |
| 我自己用 curl 測試需要登入的服務 | 路由存取權杖（個人權杖）                  |
| 在終端機管理 HsuLab              | 不需要權杖：用 [hsulab CLI](doc:cli) 登入 |

### 路由存取權杖 {#route-tokens}

- **個人權杖**代表你本人，只能用在你能開啟的自架服務。
- **服務權杖**代表一個程式，不屬於任何人，離開實驗室的人也不會讓它失效。由負責人在應用的 **存取 › 服務權杖** 建立。
- 服務要先在 [路徑規則](doc:access-protection#rules) 設「登入或權杖」或「只限權杖」，權杖才有用。

放在 `Authorization` 標頭（服務設了自訂標頭時，改用那個標頭）：

```sh title="curl"
curl https://名稱.apps.hsulab.net/api/… -H "Authorization: Bearer hsl_…"
```

入口驗證後會拿掉權杖，改用 [閘道身分標頭](doc:gateway-identity#claims) 告訴服務是哪把權杖。

### API 權杖 {#api-tokens}

- 以你的身分呼叫 `/api/v1/…`，只能做建立時勾選的範圍，而且你本人也要有那個權限。
- **不帶管理員權限**，也做不了需要再驗證身分的操作。
- 回應 403 `insufficient_scope`：權杖沒有勾這個範圍，建立一把新的。`api_token_not_allowed`：這個 API 不開放給權杖。

### 到期 {#expiry}

權杖快到期時會通知你。換新的方法：建立一把新的、更新到程式，再撤銷舊的。
