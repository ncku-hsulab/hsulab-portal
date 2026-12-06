---
id: cli
title: hsulab CLI
category: tools
summary: 在終端機管理應用、機器、SSH 與網站內容；完整指令說明在 GitHub。
audience: [member]
routes: [/cli, /cli/devices]
related: [connect-machines, connect-signing, tokens]
keywords: [cli, terminal, 終端機, install, expose, ssh, machine, site, hsulab auth login, sudo]
---

## 快速理解

`hsulab` 是 HsuLab 的指令列工具。網頁上能做的大部分事情，例如建立應用、加入機器、SSH、管理網站文章，都能在終端機完成，也方便寫成腳本或交給 AI 助理。

**安裝**：

```sh title="macOS／Linux"
curl -fsSL https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main/install.sh | sh
```

```powershell title="Windows"
irm https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main/install.ps1 | iex
```

**登入**：執行 `hsulab auth login`，在瀏覽器核准這台電腦。

登入 30 天有效，可以在 **hsulab-cli › 裝置** 隨時登出。執行 hsulab 時不要加 `sudo`，需要 root 的步驟會自己要求，見 [不要加 sudo](doc:connect-machines#no-sudo)。

完整的指令說明在 [GitHub](https://github.com/ncku-hsulab/hsulab-cli)。

## 技術細節

### 登入 {#sign-in}

- 沒有瀏覽器時（例如經 SSH 連到伺服器），會改成顯示一個網址與代碼，在任何已登入的裝置打開核准。也可以加 `--device` 指定這種方式。
- 要管理 Connect 機器時，還要「授權這台電腦」，見 [為什麼要簽署](doc:connect-signing)。

### 常用指令 {#commands}

| 指令                 | 做什麼                                          |
| -------------------- | ----------------------------------------------- |
| `hsulab app`         | 列出與管理應用                                  |
| `hsulab expose 8080` | 把本機的連接埠暫時開放成自架服務                |
| `hsulab machine add` | [加入機器](doc:connect-machines)                |
| `hsulab ssh setup`   | 設定 SSH，之後用 `ssh 機器.ssh.hsulab.internal` |
| `hsulab connect`     | 在這台電腦連到 Connect 機器上的服務             |
| `hsulab approve`     | 核准瀏覽器送來的簽署請求                        |
| `hsulab site`        | 網站的文章、成果、個人頁與圖片                  |
| `hsulab update`      | 更新到最新版；不會自動更新                      |

### hsulab expose {#expose}

- 預設是暫時的：開著指令時才有效，按 Ctrl-C 就移除。指令意外中斷時，約 2 分鐘後自動移除。
- 加上 `--service` 變成常駐：由背景代理維持，在網頁上刪除這個自架服務時，代理也會停止。
- `--via` 選擇路徑，見 [直連與經中繼](doc:connect-paths#modes)。

### 安裝的安全性 {#install}

安裝指令會檢查檔案的雜湊；電腦上有 cosign 時，也會驗證簽章。`hsulab update` 一定會驗證兩者。也可以用 `go install github.com/ncku-hsulab/hsulab-cli/cmd/hsulab@latest` 從原始碼安裝。

### 給 AI 助理 {#agents}

`hsulab agent skill install` 讓 Claude Code 等 AI 助理學會使用 hsulab。助理以你的身分、用這台電腦的權限執行，所以它能做的事和你一樣。
