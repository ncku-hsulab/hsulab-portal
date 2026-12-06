---
id: nas-mount
title: 掛載 NAS 資料夾
category: account
summary: 在 Finder、檔案總管或 Linux 使用 NAS 的個人與共享資料夾（SMB）。
audience: [member]
routes: [/account/nas]
related: [account-signin]
keywords: [NAS, SMB, CIFS, 掛載, mount, Finder, 檔案總管, 網路磁碟機, Synology, DSM, home]
---

## 快速理解

**是什麼**：NAS 的資料夾可以像電腦上的資料夾一樣開啟與存檔（SMB）。網頁版用 HsuLab 帳號直接登入；在電腦上掛載則用 **NAS 帳號** 與另外設定的 **SMB 密碼**。

**需要什麼**：

1. 連上實驗室網路或 VPN。
2. 在 **個人資料 › NAS 帳號** 設定 SMB 密碼。
3. 同一頁的 **伺服器位址** 與 **NAS 帳號**，點一下就能複製。

**怎麼做**：在檔案管理程式貼上伺服器位址，再輸入 NAS 帳號與 SMB 密碼。各系統的步驟在下面。

## 技術細節

### macOS {#macos}

1. 在 Finder 按 ⌘K（**前往 › 連接伺服器**）。
2. 貼上伺服器位址（`smb://…`），按 **連接**。
3. 選 **註冊使用者**，輸入 NAS 帳號與 SMB 密碼。可以存到鑰匙圈，之後不用再輸入。

### Windows {#windows}

1. 在檔案總管的網址列貼上伺服器位址（`\\…`），按 Enter。
2. 輸入 NAS 帳號與 SMB 密碼。
3. 要固定成磁碟機：在 **本機** 按右鍵 › **連線網路磁碟機**，貼上同一個位址，勾選 **登入時重新連線**。

NAS 帳號頁在 Windows 顯示 `\\主機\資料夾`，其他系統顯示 `smb://主機/資料夾`，兩者是同一個位置。

### Linux {#linux}

- 桌面：在 **檔案 › 其他位置** 最下方的 **連接伺服器** 貼上 `smb://…`。
- 終端機（需要 `cifs-utils`）：

```sh title="掛載到 /mnt/nas"
sudo mkdir -p /mnt/nas
sudo mount -t cifs //主機/資料夾 /mnt/nas -o username=NAS帳號,uid=$(id -u),gid=$(id -g)
```

把 `//主機/資料夾` 換成伺服器位址去掉 `smb:` 的部分、`NAS帳號` 換成你的 NAS 帳號，執行後輸入 SMB 密碼。

### 連不上時 {#troubleshooting}

- 先確認已連上實驗室網路或 VPN。
- 密碼不對：SMB 密碼和 HsuLab 登入不同；忘記了就在 **NAS 帳號** 頁更換。
- 帳號狀態要是「可以使用」才能掛載；「同步中」通常幾分鐘內完成，「同步沒完成」請找管理員。
