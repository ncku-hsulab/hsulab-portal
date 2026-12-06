---
id: cli
title: hsulab CLI
category: tools
summary: 在終端機管理應用、機器、SSH 與網站內容；完整指令說明在 GitHub。
audience: [member]
routes: [/cli, /cli/devices]
related: [connect-machines, connect-signing, tokens]
keywords: [cli, terminal, 終端機, install, expose, ssh, machine, site, hsulab auth login]
---

## 快速理解

**是什麼**：`hsulab` 是 HsuLab 的指令列工具。網頁上能做的大部分事情——建立應用、加入機器、SSH、管理網站文章——都能在終端機完成，也方便寫成腳本或交給 AI 助理。

**怎麼開始**：

```sh title="macOS／Linux"
curl -fsSL https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main/install.sh | sh
```

```powershell title="Windows"
irm https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main/install.ps1 | iex
```

接著執行 `hsulab auth login`，在瀏覽器核准這台電腦。執行 hsulab 時不要加 `sudo`，需要 root 的步驟會自己要求，見[不要加 sudo](doc:connect-machines#no-sudo)。登入 30 天有效，可以在 **hsulab-cli › 裝置** 隨時登出。

完整的指令說明在 [GitHub](https://github.com/ncku-hsulab/hsulab-cli)。

## 技術細節

### 登入 {#sign-in}

- `hsulab auth login` 開啟瀏覽器（OAuth Authorization Code + PKCE）。沒有瀏覽器時（例如經 SSH）會自動改用裝置碼：顯示一個網址與代碼，在任何已登入的裝置輸入。也可以加 `--device` 指定。
- 這台電腦會出現在 **hsulab-cli › 裝置**，名稱是「HsuLab CLI（主機名稱）」。
- 要管理 Connect 機器時，還要「授權這台電腦」，見 [為什麼要簽署](doc:connect-signing)。

### 常用指令 {#commands}

| 指令                 | 做什麼                                             |
| -------------------- | -------------------------------------------------- |
| `hsulab app`         | 列出與管理應用                                     |
| `hsulab expose 8080` | 把本機的連接埠暫時開放成自架服務；按 Ctrl-C 就移除 |
| `hsulab machine add` | [加入機器](doc:connect-machines)                   |
| `hsulab ssh setup`   | 設定 SSH，之後用 `ssh 機器.ssh.hsulab.internal`    |
| `hsulab connect`     | 開關機器服務的轉送                                 |
| `hsulab approve`     | 核准其他裝置送來的簽署請求                         |
| `hsulab site`        | 網站的文章、成果、個人頁與圖片                     |
| `hsulab update`      | 更新到最新版；不會自動更新                         |

### hsulab expose {#expose}

- 預設是暫時的：在前景執行，每 30 秒回報一次；按 Ctrl-C 刪除，或最後一次回報後約 2 分鐘由 Portal 移除。
- 加上 `--service` 變成常駐：由背景代理維持，在網頁上刪除這個自架服務時，代理也會停止。
- `--via auto|connect|direct` 選擇路徑，見 [直連與經中繼](doc:connect-paths#modes)。

### 安裝的安全性 {#install}

安裝指令會檢查檔案的雜湊；電腦上有 cosign 時，也會驗證發行檔的簽章。也可以用 `go install github.com/ncku-hsulab/hsulab-cli/cmd/hsulab@latest` 從原始碼安裝。命令補全會自動安裝。

### 給 AI 助理 {#agents}

`hsulab agent` 可以安裝讓 AI 助理（例如 Claude Code）使用 hsulab 的說明檔。助理以你的身分、用這台電腦的權限執行。
