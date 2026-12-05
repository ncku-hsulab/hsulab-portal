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

**是什麼**：GitLab、Grafana、NAS 這類服務本身支援 OIDC 或 SAML。接上 HsuLab 之後，大家用同一個 HsuLab 帳號登入，不必在每個服務各記一組密碼。

**什麼時候用**：服務已經架好、支援 OIDC 或 SAML，而且你希望由服務自己決定誰能做什麼。如果服務沒有登入功能，改用 [自架服務的存取保護](doc:access-protection)。

**會發生什麼**：成員都能建立；建立的人就是負責人。新的應用先是**未啟用的草稿**，在 **登入設定** 填好服務的回呼網址、把 HsuLab 給的設定填進服務，再啟用。

::sso-flow

## 技術細節

### 填進服務的設定 {#settings}

應用的 **登入設定** 會列出要填進服務的值：

| 設定                     | 說明                                                             |
| ------------------------ | ---------------------------------------------------------------- |
| Issuer、Discovery URL    | 服務多半只要 Discovery URL，就能自己讀到其他端點                 |
| Client ID                | 成員建立時自動產生；只有管理員能自訂。建立後不能改               |
| Client secret            | 機密 client 才有。查看前要再驗證一次身分，會留下紀錄             |
| 回呼網址（Redirect URI） | 必須和服務送來的完全相同；不接受萬用字元。HTTP 只限本機開發      |
| ID token 簽章            | ES256 或 RS256，依服務支援的選                                   |
| Scopes                   | `profile` 會帶 `preferred_username`；`sub` 永遠是不會變的帳號 ID |

### OIDC {#oidc}

- 一律使用 Authorization Code 流程。PKCE（S256）預設開啟，強烈建議保留；只有使用完全相符 HTTPS 回呼網址的機密 client，才能為了相容關閉。
- 公開 client（例如手機或單頁應用）沒有 secret，一定要用 PKCE，也拿不到 refresh token。
- 機密 client 的 secret 只放在服務的後端。畫面上的 secret 60 秒後、或視窗失去焦點時自動隱藏。

### SAML {#saml}

1. 從服務匯出 SP metadata（XML），建立時匯入。需要簽署的 AuthnRequest、至少 2048 位元的 RSA 簽章憑證，以及一個 HTTPS 的 HTTP-POST ACS。
2. 選 NameID：不會變的帳號 ID、使用者名稱或 Email。SP metadata 有加密憑證時，才能開啟斷言加密。
3. 下載 IdP metadata 與公開憑證，或把 Entity ID 與 SSO 網址填進服務。
4. 每個應用有自己的 RSA-3072 簽章金鑰與 365 天的自簽憑證；畫面顯示 SHA-256 指紋與到期日。私鑰不能下載。

SAML Single Logout 尚未支援。

### 輪替與撤銷 {#rotation}

- **輪替**立即換新，沒有重疊期：請馬上把新的 secret 或憑證更新到服務。只影響這一個應用。
- **撤銷登入憑證**會移除私密資料、停用應用並停止新的登入。服務自己已經建立的登入不會被結束；已簽出的 ID token 到期前仍可驗證。
- 撤銷後要恢復：產生新的憑證、更新服務，再手動啟用。

### 誰能管理 {#owners}

負責人、負責角色裡的人與管理員能管理應用。失去成員身分的人不能再管理。啟用、查看 secret 與更換憑證都需要最近驗證過身分。
