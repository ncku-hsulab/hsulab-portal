# Portal 收件匣 UI 交接

2026-10-02。Claude Code 在 Mac 製作合成資料 UI，主代理接入 Portal 路由、導覽與 AppShell。這是待評審預覽；真實 Worker API、mailbox ACL、正文清理及附件下載尚未接入。

設計依 `portal/MAILBOX-PLAN.md`。使用者指定 Email Worker 直接提供 API，取消 NAS 信件匯入／同步；垃圾桶保留 30 天、可還原或手動永久刪除已核定，本人管理個人信箱、共用信箱僅管理者可刪除。正式儲存（NAS 即時 API 或 D1／私人 R2）、讀取授權、aliases 與備份待確認。Cloudflare catch-all 仍是既有 Gmail forward。

## 檔案與所有權

Claude 僅新增 `apps/dashboard/mailbox-preview.html` 與 `src/features/mailbox/**`：model、sample-data、三個 components、mailbox-page、preview entry。本機 UI 使用 `.example` 網域與虛構信件；沒有讀秘密／真實郵件、呼叫 Cloudflare／NAS、增加依賴或 commit／push。

主代理新增 `pages/mailbox-preview-page.tsx` 將頁面與 preview mount 分開，修改 `app/routes.ts`／`app/app.tsx` 接入 `/mailbox`；preview entry 現在使用真正 AppShell 與明確合成 member（不建立 session、沒有 admin 角色）。其他主代理異動，包括收藏／最近使用、API、schema、部署診斷檔，均不是 Claude UI 的交付。

重用現有 PageHeader、Notice、DataState、EmptyState、FilterTabs、Avatar、Button、Input、Select、Tooltip、Skeleton、Sonner、useMediaQuery 與 globals.css token。沒有新增 UI framework 或套件。

## 開啟方式

```bash
cd /Users/henry753951/Developer/projects/lab-website/portal/apps/dashboard
mise exec -- bun run dev -- --port 5174 --strictPort
```

- Portal 內 [http://localhost:5174/mailbox](http://localhost:5174/mailbox)：既有登入後才能進入，目前仍是範例信件。
- 同一 Shell 的 [http://localhost:5174/mailbox-preview.html](http://localhost:5174/mailbox-preview.html)：不需要登入／API，供視覺評審；fake member 不會成為帳號或 session。
- 正式 Vite build 仍只有 `index.html`，preview HTML 不是額外正式網站。
- 5173 是網站，5174 是 Portal，`--strictPort` 保持回跳位址固定。既有前端曾缺少新增檔案的部分 Tailwind 樣式，主代理已重啟原 5174；不代表每次編輯都要重啟。

## 草稿行為

- ≥1280px：Portal 側邊導覽內，信箱／資料夾、列表、閱讀區三欄；較窄畫面使用列表→閱讀→返回。
- 篩選個別可存取信箱、未讀／星號／封存／垃圾桶，搜尋寄件者／收件地址／主旨；隔離匣另列，不混入「全部可存取信箱」。範例篩選不是伺服器授權。
- 開信在本頁標為已讀，星號與封存只改 state；封存後移到下一封，toast 提供復原。手機返回與 Escape 保留原列焦點。
- 附件下載 disabled；解析失敗保留原始信提示。正文純文字，沒有可用撰寫／寄信／任意回覆操作。
- 移到垃圾桶有復原 toast，從一般資料夾／未讀數排除；垃圾桶可還原原資料夾或透過 AlertDialog 確認永久刪除。顯示刪除時間加 30×24 小時的期限，但預覽沒有自動清理排程。個人與管理權可見刪除按鈕；合成「活動與報名」唯讀信箱不提供刪除。
- 預覽狀態是一般、服務無法連線、載入中、載入失敗、沒有信件；「重設」還原假資料。文案為最後更新／API 連線失敗，沒有 NAS 同步時間或匯入延遲。

## 實際檢查

Claude 原先單次 desktop／mobile 觀察涵蓋選信、搜尋無結果、星號、封存與 Escape；typecheck 後曾小幅改碼。主代理接手後已補查，而不是沿用舊 typecheck 作為最終證據。

主代理目前 revision：

- dashboard `mise exec -- bun run typecheck` 通過；mailbox／路由範圍 Oxlint（React＋JSX a11y）通過；Oxfmt 已格式化異動檔案。
- 新增垃圾桶後，`bun test test/mailboxModel.test.ts` 單一檢查通過（11 assertions，16ms）：正常資料夾／未讀數排除垃圾桶、信箱篩選隔離、還原保留星號與原資料夾、30 天期限。這只驗合成資料模型，不是 Worker 自動清理驗收。
- 實際同一 Portal AppShell 1280px：收件匣導覽項、開信閱讀、未讀數更新；document width 1280，無水平溢出，無舊同步文案。
- 390×844：開信焦點移到主旨，返回列表焦點回原信件；底部有 Portal 信箱導覽，document width 390，無水平溢出。
- 新增垃圾桶的桌面觀察：唯讀共用信箱沒有刪除操作；管理者將範例信移入後垃圾桶 1→2 封、還原後 2→1；永久刪除確認預設焦點在「取消」，取消後信件保留，確認後只移除該範例信，空列表焦點仍留在信件區。
- 截圖：工作區 `artifacts/mailbox-planning-20261002/mailbox-desktop.png` 與 `mailbox-mobile.png`，包含 Portal 導覽與範例資料橫幅。
- 原預覽 tab 暫無回應，使用同一瀏覽器新頁籤恢復；沒有因此重启其他服務或重跑 SSO／容器測試。

## 尚未驗證／串接

- 真實 catch-all、Worker API、雲端資料保存、ACL、CSRF 寫入、惡意 HTML／附件下載均未實作或驗收。預覽的未讀與篩選不能當作這些證據。
- reduced-motion 只檢查程式（useReducedMotion／既有全域設定），未在這個最終 Shell revision 模擬；未逐一驗證螢幕閱讀器、全部 Tab 次序與各個錯誤狀態。
- 封存 toast 的「復原」未實際確認；開信即已讀、封存跳下一封仍是待評審 UI 行為。
- 正式 UI 的資料型別由 OpenAPI 產生，替換 Preview 型別；列表／計數／搜尋在 Worker 依 actor ACL 查詢，前端不做授權。GET detail 不改已讀，閱讀動作另 PATCH absolute state。
- 正式附件經物件授權後串流；純文字優先，HTML 清理及隔離完成後才開放。
- NAS 即時 API／D1＋私人 R2 的正式儲存選擇與 mailbox 存取模式問題已提出；舊 R2 作 NAS 緩衝方案已取消。未定案前不配置真實資源或改收信規則。

此次只做新增範圍的型別／lint／format 與基本 UI 觀察；沒有再跑全 repo、身份、Docker 或長時間壓測。
