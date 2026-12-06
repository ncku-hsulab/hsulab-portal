---
id: connect-paths
title: 直連與經中繼
category: connect
summary: 入口怎麼把請求送到 Connect 機器上的服務，以及機器怎麼連到中繼。
audience: [member, owner]
routes: [/connect]
related: [connect-machines, app-kinds]
keywords: [relay, 中繼, direct, QUIC, TCP, UDP, WebSocket, tunnel, 路徑, 自動]
---

## 快速理解

入口把請求送到你機器上的服務，有兩條路：

- **直連**：入口能直接連到機器（例如機器在實驗室網路裡），最快。
- **經中繼**：連不到時（機器在宿舍或家裡），經 `relay.hsulab.net` 轉送，全程加密。

自架服務的 **路徑** 預設是 **自動**：能直連就直連，不行就經中繼。多數情況不用改。

::connect-paths

## 技術細節

### 路徑設定 {#modes}

| 選項         | 什麼時候用                                                               |
| ------------ | ------------------------------------------------------------------------ |
| 自動（預設） | 一般情況                                                                 |
| 只用直連     | 一定要走直連；服務要自己驗證 [`X-HsuLab-Identity`](doc:gateway-identity) |
| 只經中繼     | 直連位址不穩定，或不想讓入口直接連到機器                                 |

- 只聽 `127.0.0.1` 的服務一定經中繼。
- 直連暫時連不到時，同步狀態會顯示「已生效 · 經中繼」，服務照常運作。
- 指令列：`hsulab expose --via auto|direct|connect`。

### 機器怎麼連到中繼 {#transports}

機器上的 hsulabd 會一直維持一條連到中繼的連線：

::connect-transports

1. 先試 **QUIC**（UDP 443），比較快，多個請求也不會互相卡住。
2. 網路擋 UDP 時，改用 **TCP 443**。兩者其實同時嘗試，先連上的勝出。
3. 都不通時，才用 **WebSocket**，給只允許 HTTP 代理的網路。

退回 TCP 後，每 5 分鐘會再試一次 QUIC。目前用哪一種，在機器的 **設定 › 連線** 查看。

### 安全與限制 {#limits}

- 經中繼的轉送與 SSH 是端對端加密，中繼只看得到加密後的資料。
- 中繼停擺時，只有經中繼的服務會中斷；Portal、直連的服務與 NAS 不受影響。
- 沒有流量或頻寬配額。
- 機器之間、或機器和你的電腦之間，不會點對點直接連線：都經中繼。
