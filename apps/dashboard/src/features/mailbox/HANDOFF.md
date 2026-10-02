# Portal 收件匣交接

2026-10-03：已保留 Claude 最新桌面三欄／手機列表與阅读頁 UI，正式 /mailbox 改接登入 BFF → Email Worker → NAS PostgreSQL／私有 S3。已核定 NAS 即時 API、保留 Gmail、30 天垃圾桶及本人／共用管理者權限；postal-mime 4.0.2 已加入。

正式契約由 API OpenAPI 產生；client.ts 在信任邊界驗證回應，mailbox-live-page.tsx 管理伺服器列表／搜尋／cursor 與狀態。MailboxPage 保留原 UI 與無障礙互動，讀信後才明確 PATCH 已讀；寫入確認後更新，CAS 衝突提示重新整理，不自動重送變更。

sample-data.ts 和 mailbox-preview.html 僅供本機設計預覽；正式 Vite build 只產生 index.html，正常 Portal 不 import 合成資料或建立示範 session。前端不決定存取 ACL、不取得服務 token／S3 key、不渲染信件 HTML。附件與原始信都用同源授权串流下載。

目前檢查：API／Dashboard／Worker 型別與異動範圍 lint、format；一個實際隔離 DB／私有 S3 flow，涵蓋 MIME、跨信箱、狀態 CAS、CSRF、垃圾桶及清理中斷重試。Worker runnable check 使用合成請求，覆蓋簽章綁定與 Gmail／NAS 各自失敗，不寄真實測試信。這些不能替代正式 catch-all 投遞或本人登入的觀察。

先前設計截圖與桌面／手機觀察是合成資料記錄；已保留焦點返回、手機捲動還原、keyboard 列表及 reduced-motion 分支。本輪不重跑全套身份／容器演練。第一批個人／共用地址與擁有者待提供；未知收件地址交給指定管理員隔離匣。詳細權限、容量與操作見四層上方 MAILBOX-PLAN.md。
