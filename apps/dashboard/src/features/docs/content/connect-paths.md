---
id: connect-paths
title: 直連與經中繼
category: connect
summary: Connect 怎麼把請求送到你的機器，以及為什麼先用 QUIC、再退回 TCP。
audience: [member, owner]
routes: [/connect]
related: [connect-machines, app-kinds]
keywords: [relay, 中繼, direct, QUIC, TCP, UDP, WebSocket, tunnel, 路徑, 自動]
---

## 快速理解

入口要把請求送到 Connect 機器上的服務，有兩條路：

- **直連**：入口能直接連到機器時（例如機器就在實驗室網路裡），請求直接過去，最快。
- **經中繼**：連不到時（機器在宿舍或家裡），經由 `relay.hsulab.net` 轉送。

預設的 **自動** 會先試直連，不行就改走中繼，你不用自己判斷。

機器本身和 HsuLab Connect 之間一律經中繼、全程加密，優先用 QUIC，網路擋 UDP 時改用 TCP 443。

::connect-paths

## 技術細節

### 路徑設定 {#modes}

自架服務的 **路徑** 有三個選項：

| 選項         | 行為                                                          |
| ------------ | ------------------------------------------------------------- |
| 自動（預設） | 入口探測得到機器在核准網段內的 `IP:連接埠` 就直連，否則經中繼 |
| 只用直連     | 一律直連；應用需自行驗證 `X-HsuLab-Identity`                  |
| 只經中繼     | 一律經 `relay.hsulab.net`                                     |

只聽 `127.0.0.1` 的服務一定經中繼。直連的位址暫時連不到時，狀態會顯示「暫時經中繼」。`hsulab expose --via auto|connect|direct` 是同一件事的指令列版本。

### hsulabd 怎麼連到中繼 {#transports}

機器上的 hsulabd 會一直維持一條連到中繼的連線，經中繼的請求都走這條。它用三種方式競速：

::connect-transports

1. **QUIC（UDP 443）**先開始。
2. 300 毫秒後同時開始 **TLS over TCP 443**（多條串流以 yamux 分開），先連上的勝出，整個過程限 3 秒。
3. 兩者都不通時，才用 **WebSocket**（`wss://relay.hsulab.net/v1/ws`）。

勝出的方式依網路記住；退回 TCP 後，每 5 分鐘再試一次 QUIC，成功後只把新的串流移回 QUIC。機器的 **設定 › 連線** 顯示目前用的方式：QUIC、TCP（備用）或 WebSocket（備用）。畫面只顯示用哪一種，不顯示為什麼退回。

機器之間、或機器和你的電腦之間沒有點對點的直接連線：Connect 的流量都經中繼。上面的「直連」指的是入口直接連到自架服務的位址，不經過 Connect。

### 為什麼先用 QUIC {#why-quic}

- **串流互不阻塞**：一條連線上同時有很多請求。TCP 掉一個封包，後面所有串流都得等它重送；QUIC 每條串流各自重送。
- **握手更快**：QUIC 把傳輸與加密的握手合在一起，重新連線比 TCP + TLS 少一輪往返。

### 為什麼還需要 TCP {#why-tcp}

有些網路（例如部分校園或公司網路）擋外連的 UDP，QUIC 就連不上。TCP 443 和一般 HTTPS 一樣，幾乎到處都能通，所以同時嘗試、取先連上的那個。WebSocket 是最後手段，給只允許 HTTP 代理的網路。

### 安全與限制 {#limits}

- 經中繼的轉送與 SSH 是端對端加密的（Noise IK），中繼只看得到加密後的位元組。
- 中繼停擺時，經中繼的服務會中斷；Portal、入口、直接連線的服務與 NAS 不受影響。
- 沒有流量配額或頻寬上限，只有保護用的上限：例如每台機器 4,096 條同時串流、每人 256 條。
- 同一個區網內機器對機器直接連線（P2P）尚未支援。
