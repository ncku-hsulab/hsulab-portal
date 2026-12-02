# HsuLab 前端 UI 方向與選型狀態

本文件供 `website` 與 `portal` 的新 agent 閱讀。兩個 repo 並行、維持一致的設計語言，但不共用執行期 UI 原始碼或要求完全相同的畫面密度。功能以各自的 `REQUIREMENTS.md` 為準，程式與 CSS 規範見 [CODING_STYLE.md](CODING_STYLE.md)，目前首頁視覺基準見 `website/design.md`。**使用者提供的 UI 技術清單有 GPT 草稿成分；下列候選不等於已批准安裝、版本或正式架構。**

## 已確認的方向

- 優先考慮 React 生態、shadcn/ui 作為可客製化 UI 基礎、Tailwind CSS 作為正式版主要樣式工具。shadcn/ui 提供元件原始碼，**不是 React 框架**；Next.js 與 TanStack Start 仍須依兩個產品的需求比較，不因元件範例使用 `next/link` 就選 Next.js。
- 網站與入口共享視覺語言和設計原則；公開網站可有較鮮明的研究敘事，入口與管理介面優先清楚、高效。H015-01 標誌已於 2026-09-30 核定並同步到兩個 repo；其餘全站色彩、字體、導覽及內頁尚未定稿。`website/design.md` 記錄標誌與首頁原型現況。
- 動畫服務於狀態轉換、資訊層級、導覽與內容揭露。避免 glow、粒子、漸層、玻璃效果和無意義常駐動畫堆砌；網站原型已有粒子視覺，不代表要擴張到全站。
- 嚴格 TypeScript、不用 `any`；CSS 分全域 token／基礎、頁面構圖、元件作用域。2026-09-30 已核定兩個 repo 使用 Bun 1.3.14 與 bun.lock；網站正式 SSR 用 Bun，Portal 身份服務因 oidc-provider 相容邊界保留 Node 24.20.0／TypeScript／Prisma。dashboard 前後端分離並以明確 API 溝通；新增 UI 依賴仍須按實際需求確認。
- Approved on 2026-10-05: Portal uses `@tanstack/react-query` 5.104.1 (MIT, React 19 compatible) for list caching and background refresh. Private cache stays in memory and is cleared on sign-out or session expiry.
- 新的功能、UX、技術、資料或安全決策由主代理提出選項、建議及取捨，獲使用者確認後才實作依賴該決策的部分。小型例行實作不需逐項請示。

- 2026-12-02 使用者核定：登入後介面（Portal、網站管理區）要像 iOS／iPadOS App，不像網頁。具體規則有 Apple 式短文案、設定式分組、手機點進子頁、iPad 分割畫面、sticky 導覽與分頁，以及不可左右滑的分頁列；詳細範本見 `portal/docs/UI-PATTERNS.md`，摘要在 `AGENTS.shared.md`。Portal「我的工作區」首頁是應用列表。

## 元件與互動：按需採用，不預裝全套

| 用途 | 優先方向 | 使用邊界 |
| --- | --- | --- |
| 一般 UI | shadcn/ui + Tailwind CSS | 選定框架與版本後只加入所需元件；注意原始碼維護與無障礙。 |
| 元件動效 | Motion | 進出場、layout／shared layout、hover／press、局部 scroll reveal。 |
| 長篇捲動敘事 | GSAP + ScrollTrigger | 複雜時間軸、pinning、區段同步；不要與 Motion 同時控制同一屬性。 |
| 特殊互動 | Great UI、Motion Primitives、Animate UI | 先看既有元件與授權、鍵盤、手機、SSR、reduced-motion；挑選或改造需要的，不做全站依賴清單。偏好 morphing dialog／popover 等有意義的狀態轉換。 |
| 視覺參考 | Magic UI、Cult UI、Kokonut UI、Aceternity UI、Animata | 僅在需求適合時參考或選擇性複製；不形成全站設計語言，也不為了特效而引入依賴。 |

Great UI 的 Floating Menu、Animated Link、Accordion、TextReveal／Typography 與 Page Transition 是已提出的探索對象，**不是每一頁必裝的元件**。全文超連結的動效應由安全的內容渲染器和共用連結呈現處理，不靠掃描 DOM 改寫，也不能破壞語意、換行、焦點或正常導覽。複雜轉場要有返回、載入失敗和 reduced-motion 的可用路徑。

## 功能性 UI 的候選組合

- 表單：React Hook Form + Zod + shadcn 呈現是使用者草稿中的偏好；現有網站規格另列 TanStack Form 候選。正式選一套前，應比較所選框架、伺服器驗證、表單複雜度及維護成本。Zod 不代替伺服器端授權與驗證。
- 資料表：簡單內容用語意化 HTML／shadcn Table；需要排序、篩選、分頁、欄位顯示或選取時再考慮 TanStack Table。虛擬化是獨立的實作選擇，不因採 TanStack Table 就自動具備。
- 日期：先確認預約與時區語意；Calendar／Date Picker 可評估 shadcn 生態、React DayPicker 與 date-fns，但不用為一個日期欄位引進完整 UI framework。
- 搜尋／命令：shadcn Command／cmdk 僅在確有跨功能搜尋、combobox 或快捷操作時採用。
- 即時回饋：shadcn Alert／Progress／Skeleton 與 Sonner 是候選；持久通知和 email 是產品資料流程，不是 toast 元件。
- MUI、Ant Design、Mantine 不作主要視覺基礎；不是對它們品質的否定，而是本案重視 source-level 客製化及學術形象。不要再加入第二個大型 UI framework 只為補一種元件。

## 待決，不能由 agent 猜定

1. 兩個 repo 的正式 React 框架與版本：Next.js、TanStack Start，或其他具體方案；需比較 SSR／SEO、OIDC、部署、穩定度及生態。
2. 表單狀態管理採 React Hook Form 或 TanStack Form；要以具體頁面需求驗證。
3. 首頁原型 token 是否延伸為正式共用 design system，以及 portal 的字體、密度、導覽、動效限制。
4. 任何新套件的確切版本、授權、SSR／可及性／效能適配、安裝方式與鎖檔變更。

參考官方文件：[shadcn/ui](https://ui.shadcn.com/docs)、[TanStack Start 安裝](https://ui.shadcn.com/docs/installation/tanstack)、[Motion](https://motion.dev/docs/react)、[Motion Primitives](https://motion-primitives.com/docs/installation)、[Animate UI](https://animate-ui.com/docs)、[TanStack Table 虛擬化](https://tanstack.com/table/latest/docs/framework/react/guide/virtualization)。
