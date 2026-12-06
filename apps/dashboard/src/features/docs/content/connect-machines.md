---
id: connect-machines
title: 加入機器
category: connect
summary: 把伺服器或電腦加入 HsuLab Connect，之後就能開放服務、分享與用 SSH 連入。
audience: [member]
routes: [/connect, /connect/add]
tours: [connect.add-machine, connect.share]
related: [connect-paths, connect-signing, cli]
keywords: [hsulabd, machine add, enroll, 代碼, 指紋, SSH, 分享, 存取請求, sudo]
---

## 快速理解

HsuLab Connect 讓沒有公開 IP 的機器也能開放服務、用 SSH 連入，也不必改防火牆。機器在實驗室、宿舍或家裡都可以。

1. 在你的電腦安裝 [hsulab CLI](doc:cli)，執行 `hsulab machine add`。第一次會先請你登入，並「授權這台電腦」。
2. 選要加入哪台：**這台電腦**、**另一台（透過 SSH）**，或 **在另一台裝置核准（顯示代碼）**。
3. 確認機器與一開始的設定，然後**簽署**。

機器幾秒內上線，出現在 **HsuLab Connect**。它只接受你簽署的設定，見 [為什麼要簽署](doc:connect-signing)。

::connect-enroll

## 技術細節

### 三種加入方式 {#methods}

```sh title="從電腦（建議）"
hsulab machine add --ssh user@host --name gpu1
```

```sh title="在機器上"
hsulab machine add --code
```

```sh title="批次（管理員）"
hsulab machine join-token --count 10 --expires 1h
hsulab machine add --kind LAB --join-secret <token>
```

- **從電腦**：你能用 SSH 登入的伺服器。經 SSH 安裝，由你的電腦直接簽署，不必比對代碼。
- **在機器上**：終端機會顯示代碼與 QR code。用手機掃描，或到 **HsuLab Connect › 加入機器** 輸入代碼。
- **批次**：在你的電腦產生一組加入權杖，在每台實驗室機器上用它加入。

用代碼加入時，畫面與終端機會顯示同樣的 6 個字。逐一比對，一樣才簽署；不一樣就取消，可能有人在冒用你的帳號。

### 本機登入帳號 {#ssh-accounts}

用 HsuLab 帳號 SSH 登入時，每個人進入的是這台機器上的一個**本機帳號**，不是 HsuLab 帳號本身。機器頁面 **SSH › 本機登入帳號** 每一列是一個人，右邊的「本機 lin」就是他登入後的本機帳號。點一列可以看到：

| 欄位         | 意思                                                                             |
| ------------ | -------------------------------------------------------------------------------- |
| HsuLab 帳號  | 這個人在 HsuLab 的使用者名稱                                                     |
| 本機帳號     | 登入這台機器用的帳號，以及怎麼決定的：「預設：與 HsuLab 帳號同名」或「另外指定」 |
| 在這台機器上 | 機器最近一次回報時，這個本機帳號是否存在                                         |

「在這台機器上」的狀態：

- **已找到**：帳號存在，列上不另外標示。
- **找不到**：機器上沒有這個本機帳號，用它登入會失敗。在機器上建立帳號，或改用其他本機帳號（共用伺服器模式除外：hsulabd 會在本人確認後建立）。
- **未回報**：機器還沒回報有哪些帳號，可能離線，或 hsulabd 版本較舊。更新 hsulabd 後會自動回報。

規則：

- 沒有另外指定時，用和 HsuLab 帳號名稱相同的本機帳號；HsuLab 帳號 `lin` 就登入本機帳號 `lin`。
- 如果那個名稱在機器上是系統帳號或保留名稱（如 root、daemon），不會自動使用，列上顯示「不能登入」，要由擁有者或簽署者另外指定。
- 擁有者與簽署者可以改用其他本機帳號，要用 Passkey 簽署；移除立即生效，並中斷進行中的連線。

### 不要加 sudo {#no-sudo}

直接執行 `hsulab machine add`，前面不要加 `sudo`。需要 root 的步驟（安裝 hsulabd）會自己用 sudo 要求密碼；其他步驟要用你的帳號執行，才找得到你的登入。

看到 `sudo: hsulab: command not found` 時，拿掉 `sudo` 再執行一次。

### 一開始的設定 {#review}

簽署前可以調整機器一開始允許什麼，例如 SSH、用 HsuLab 帳號登入、是否允許管理員連線。之後都能在機器的設定裡改。管理員預設**不能**連進你的機器，一開始也沒有分享給任何人。

### 加入之後 {#after}

- **開放服務**：新增自架服務時選 **HsuLab Connect**，再選這台機器與服務。
- **SSH**：執行一次 `hsulab ssh setup`，之後用 `ssh 機器名稱.ssh.hsulab.internal` 連入，VS Code Remote-SSH 也能用。機器上的 SSH 伺服器沒開時，SSH 頁面最上面會寫出要去哪裡打開，例如 Mac 的「遠端登入沒有開啟」：**系統設定 › 一般 › 共享 › 遠端登入**。
- **分享**：在機器頁面分享給其他人或角色，選對方可以做什麼與期限。
- **存取請求**：其他人可以請求使用你的機器。在 **HsuLab Connect › 存取請求** 核准或拒絕；請求 24 小時後失效。結束授權會中斷已開的連線。
