---
id: app-kinds
title: 三種應用
category: apps
summary: 書籤、單一登入應用、自架服務：差在誰檢查登入。
audience: [member, owner]
routes: [/services/apps, /admin/apps]
tours: [app.add, app.add-connect]
related: [sso-apps, access-protection, connect-machines]
keywords: [bookmark, sso, route, 書籤, 自架, 應用目錄, 我的應用]
---

## 快速理解

在 **我的應用 › 新增** 建立應用。先選種類：

- **書籤**：只放一個連結，例如課程網站、Overleaf。
- **單一登入應用**：服務已經架好，也支援 OIDC 或 SAML，例如 GitLab、Grafana。改成用 HsuLab 帳號登入。
- **自架服務**：你自己架的服務，例如 Jupyter、模型 API。用 `名稱.apps.hsulab.net` 開放，由 HsuLab 的入口先檢查登入，服務不必自己做。

::app-kinds

接著依畫面填完，最後按 **確認**：

- 自架服務**立即生效**，10 秒內可以復原。
- 書籤與單一登入應用先存成**未啟用的草稿**，設定好再啟用。

> [!WARN] 書籤沒有任何保護：「誰看得到」只決定誰在目錄裡看到它，知道網址的人仍然能直接開啟。

## 技術細節

### 自架服務怎麼連到你的服務 {#connections}

::app-connections

- **直接連線**：服務在實驗室網路（管理員核准的網段）或叢集內。填 `位址:連接埠`，機器上不必安裝任何東西。
- **HsuLab Connect**：機器沒有公開 IP、或不在實驗室網路裡。機器上執行 hsulabd，選機器與服務即可，見 [加入機器](doc:connect-machines)。

叢集內的服務填 `服務.命名空間.svc`，服務重建後仍有效。如果命名空間有 NetworkPolicy，記得允許 Traefik 與 `portal-gateway-agent` 連入，否則請求與「測試連線」都會失敗。

### 直接連線能連到哪裡 {#direct-reach}

入口會轉送到你填的任何位址，只要它在管理員核准的網段內，或是叢集內的服務；本機、節點、Pod 網段與入口自己的位址一律封鎖。所以核准網段裡的每台機器，任何能新增自架服務的人都能把它開放出去。機器上有不該公開的管理介面時，改用 HsuLab Connect：只有機器設定裡開放給自架服務的服務才連得到。

### 目錄裡的位置 {#directory}

- 「誰看得到」只影響應用目錄。誰能**開啟**由服務自己（單一登入應用）或 [存取保護](doc:access-protection)（自架服務）決定。
- 沒選類別的應用：成員建立的列在「成員的應用」，管理員建立的列在「未分類」。
- 負責人可以是一個人或一個團隊角色（管理員在 **系統設定 › 角色** 建立）。角色裡的每個人都能管理這個應用。
