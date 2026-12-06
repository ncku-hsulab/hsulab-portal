---
id: connect-machines
title: 加入機器
category: connect
summary: 把伺服器或電腦加入 HsuLab Connect，之後就能開放服務、分享與用 SSH 連入。
audience: [member]
routes: [/connect, /connect/add]
tours: [connect.add-machine, connect.share]
related: [connect-paths, connect-signing, cli]
keywords: [hsulabd, machine add, enroll, 代碼, 指紋, SSH, 分享, 存取請求]
---

## 快速理解

**是什麼**：HsuLab Connect 讓一台機器不需要公開 IP、不必改防火牆，就能開放服務給大家用。機器上執行 `hsulabd`，它會主動連到 HsuLab。機器可以在實驗室、宿舍或家裡。

**什麼時候用**：你的服務在沒有公開 IP 的機器上，或你想用 SSH 從外面連進實驗室的伺服器。

**怎麼做**：

1. 在自己的電腦執行 `hsulab machine add --ssh user@host`（建議），或在機器上執行 `hsulab machine add` 取得 8 碼代碼。
2. 頁面會顯示是哪台機器要求加入；在機器上加入時，還要逐一比對畫面與終端機上的 6 個字。
3. 你確認後**簽署**。機器從此只接受你簽署的設定，幾秒內上線。

::connect-enroll

## 技術細節

### 三種加入方式 {#methods}

| 方式           | 指令                                                      | 適合                                                                             |
| -------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 從電腦（建議） | `hsulab machine add --ssh user@host --name gpu1`          | 你能用 SSH 登入的伺服器。經 SSH 安裝並在你的電腦簽署，不經過入口，也不用比對代碼 |
| 在機器上       | `hsulab machine add`                                      | 你能直接操作的機器。終端機顯示代碼（例如 `WDJB-MJHT`），在 **加入機器** 頁面輸入 |
| 批次（管理員） | `hsulab machine join-token --lab --count 10 --expires 1h` | 一次加入多台實驗室機器。加入權杖由你的電腦簽署，入口無法偽造                     |

在機器上加入時，畫面與終端機會顯示同樣的 6 個字（來自 EFF 的短字表）。一個一個比對，一樣才繼續；不一樣就取消——可能有人在冒用你的帳號。

### 簽署時決定什麼 {#review}

簽署前會列出這台機器一開始允許什麼，之後都能在機器的設定裡改：

- 類型：個人機器或實驗室機器。
- 簽署者：誰能改這台機器的設定。
- SSH、入口憑證登入、是否允許管理員連線（預設不允許）。
- 分享對象（預設沒有）。

機器金鑰存在 TPM，或 `/var/lib/hsulabd/machine.key`（只有 root 能讀）。第一台機器加入時需要一次 Passkey，因為它會寫進你的簽章鏈。為什麼要簽署，見 [為什麼要簽署](doc:connect-signing)。

### 加入之後 {#after}

- **開放服務**：新增自架服務時選 HsuLab Connect，再選這台機器與服務。路徑見 [直連與經中繼](doc:connect-paths)。
- **SSH**：執行 `hsulab ssh setup` 寫入 `~/.ssh/config`，之後用 `ssh 機器名稱.ssh.hsulab.internal`；VS Code Remote-SSH 也能用。主機金鑰來自簽署過的文件，不會出現「是否信任」的提問。
- **分享**：在機器頁面分享給其他人或角色，選可以做什麼（查看、轉送、SSH）、本機帳號與期限。管理員預設沒有通道或 SSH 權限。
- **存取請求**：其他人可以請求使用你的機器（1 小時到永久，預設 4 小時）。你在 **HsuLab Connect › 存取請求** 或用 `hsulab machine requests approve` 簽署核准；請求 24 小時後失效。結束授權會中斷已開的連線。

### 登入帳號 {#ssh-accounts}

用 HsuLab 帳號登入（`hsulab ssh`）時，每個人以機器頁面 **SSH › 登入帳號** 列出的本機帳號進入。擁有者與簽署者在那裡為每個人選帳號：

- 預設建議與 HsuLab 帳號同名的本機帳號；也可以選 HsuLab 建立的帳號，或輸入其他帳號。
- 新增或更換帳號會放寬存取，要用 Passkey 簽署；移除立即生效，並中斷進行中的連線。
- 標示「未設定」的人不能用 HsuLab 帳號登入，但自己的金鑰和密碼照常可用。
- root 可以完全控制機器，只在必要時使用。

機器必須已有這個帳號（共用伺服器模式除外：hsulabd 會在本人確認後建立）。頁面只知道 HsuLab 建立的帳號，其他本機帳號請自己確認存在。

### 不要加 sudo {#no-sudo}

直接執行 `hsulab machine add`、`hsulab machine reset-lock`，前面不要加 `sudo`。需要 root 的步驟（安裝 hsulabd、用機器金鑰簽署）會自己透過 sudo 要求密碼，其餘步驟用你的帳號執行，登入與裝置金鑰才找得到。

如果看到 `sudo: hsulab: command not found`，拿掉 `sudo` 再執行一次：hsulab 裝在 `~/.local/bin`，不在 sudo 搜尋的路徑（`secure_path`）裡。
