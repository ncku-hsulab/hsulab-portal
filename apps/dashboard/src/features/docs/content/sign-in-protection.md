---
id: sign-in-protection
title: 登入防護
category: account
summary: 擋下程式大量嘗試登入，不把真人鎖在門外。
audience: [member, admin]
routes: [/admin/system]
related: [account-signin]
keywords: [sign-in, login, Turnstile, Cloudflare, captcha, 人機驗證, 封鎖, rate limit, 信任網段]
---

## 快速理解

登入、寄驗證碼這類動作有次數上限，用來擋程式大量嘗試。一般使用不會碰到。

- 從校外登入時，可能要先通過一次**人機驗證**。登入成功後，這個瀏覽器之後就不用再驗證。
- 同一個位址嘗試太多次會**暫時封鎖**，時間到自動解除。
- 在實驗室、校園或 VPN 的**信任網段**內，不會被封鎖，也不需要人機驗證。

被擋住又急著登入時，連上 VPN 再試，或請管理員解除封鎖。

## 技術細節

### 封鎖 {#blocks}

- 同一位址超過上限就封鎖，24 小時內依序 15 分鐘、1 小時、24 小時，到期自動解除。
- 同一帳號輸錯太多次也會暫停那個帳號，在信任網段內也一樣。這是為了保護帳號，不能靠換網路繞過。

### 管理員 {#admin}

在 **系統設定 › 登入防護**：

- **封鎖中** 列出目前被封鎖的位址，可以 **解除**，或直接 **加入信任網段**。
- **信任網段** 只加入實驗室、校園或 VPN 的網段，例如 `140.116.0.0/16`。加入時，這些位址的封鎖會一併解除。
- 人機驗證使用 Cloudflare Turnstile，部署時設定 `TURNSTILE_SITE_KEY` 與 `TURNSTILE_SECRET_KEY` 才會啟用。Cloudflare 連不上時照常放行，但次數上限會變嚴。
