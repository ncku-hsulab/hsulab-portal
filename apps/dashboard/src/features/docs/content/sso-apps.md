---
id: sso-apps
title: 單一登入應用
category: apps
summary: 讓已經架好的服務用 HsuLab 帳號登入（OIDC 或 SAML）。
audience: [owner, admin]
routes: [/services/apps, /admin/apps]
related: [app-kinds, access-protection]
keywords: [OIDC, SAML, SSO, client secret, PKCE, redirect uri, 回呼網址]
---

## 快速理解

讓 GitLab、Grafana 這類支援 OIDC 或 SAML 的服務改用 HsuLab 帳號登入。服務沒有登入功能時，改用 [自架服務](doc:access-protection)。

1. **我的應用 › 新增**，選 **單一登入應用**，再選 OIDC 或 SAML。
2. 在應用的 **登入設定** 填服務的回呼網址（OIDC），或匯入服務的 SP metadata（SAML）。
3. 把同一頁 **填入目的應用** 列出的值，填進服務的登入設定。
4. 在 **存取 › 誰能登入** 選哪些角色可以登入。
5. 回到 **概覽** 啟用。

新應用在啟用前是草稿，沒有人能用它登入。登入後能做什麼，仍由服務自己決定。

::sso-flow

## 技術細節

### 填進服務的值 {#settings}

多數服務只要 **Discovery URL**、**Client ID** 與 **Client secret** 就能自己讀到其他端點。

- **回呼網址**要和服務送來的完全相同，大小寫與結尾的 `/` 都算。
- **Client secret** 只放在服務的後端。查看前要再驗證一次身分，並留下紀錄。
- `sub` 是不會變的帳號 ID，用它對應帳號；`preferred_username` 與 Email 可能會改。

### OIDC {#oidc}

- 一律用 Authorization Code 流程，PKCE 預設開啟，請保留。
- 手機 App 或單頁應用用**公開 client**：沒有 secret，一定要用 PKCE，也拿不到 refresh token。
- 服務不支援 ES256 簽章時，在 **ID token 簽章** 改用 RS256。

### SAML {#saml}

1. 從服務匯出 SP metadata，匯入到 **登入設定**。服務的登入要求必須簽署。
2. 選 **NameID**：服務用來對應帳號的欄位。
3. 把 IdP metadata（或 Entity ID 與 SSO 網址、憑證）填進服務。

每個應用有自己的簽章憑證，私鑰不能下載。尚未支援 SAML 單一登出。

### 輪替與撤銷 {#rotation}

- **輪替**立即換新，舊的 secret 或憑證馬上失效：換完立刻更新到服務，否則登入會失敗。
- **撤銷登入憑證**會停用應用並擋下新的登入。服務裡已經登入的人不會被登出。
- 撤銷後要恢復：產生新的憑證、更新到服務，再手動啟用。

### 誰能管理 {#owners}

負責人、負責角色裡的人與管理員。啟用、查看 secret 與換憑證前，都要再驗證一次身分。
