# Portal UI patterns (canonical, 2026-12-02)

The Portal looks and behaves like an app, not a web page. This file is the standard every page in 我的工作區 and 管理主控台 follows. It replaces ad-hoc layouts: pages compose the primitives below instead of hand-rolling headers, paragraphs and lists. Structure (contexts, sidebar, routes) is in [CONSOLE-IA.md](CONSOLE-IA.md); the shared rules are in `../AGENTS.md`, `devtools/UI_STACK.md` and `devtools/CODING_STYLE.md`.

Standing rules still apply: no extra borders or frames; full-bleed on phones; zh-Hant only; deletion is never blocked; fix prerequisites inline; every motion has a still form under `prefers-reduced-motion`.

## 1. Page templates

Every page is one of these. If a page mixes two, split it (a drill-in or a separate page).

| Template | Use for | Shape |
| --- | --- | --- |
| **a. List** | 應用, 機器, 成員, 路由, 權杖, 稽核 | Large title (collapses into the nav bar on scroll) · optional sticky search/filter bar · rows in inset groups |
| **b. Detail / settings** | 帳號安全, 驗證器, a machine, an app, a user | Large title · inset grouped sections, each with a short caption and at most one footnote line · row = icon · label · value · chevron or switch |
| **c. Form / edit** | rename, new route, new token | Large title · grouped fields (`FieldRow`) · Save/Done on the title's line (`NavButton`, or `SaveBar`, which also puts its button there) — never a bottom bar |
| **d. Ceremony** | sign, approve, create a chain, reset | Full screen, no shell nav · one hero · one sentence (title) · at most one short line · one primary action · quiet exits |
| **e. Empty state** | any list with nothing in it | One line · at most one action |

Different kinds of item never stack on one long page: they go in separate groups, or one level down.

### Ceremony signers (signing UX, 2026-12-03)

A signing ceremony asks for the least that is safe, in this order (hsulab-connect PROTOCOL.md 12.3):

1. **This browser.** The sign-in Passkey also authorized this browser for the whole sign-in. The primary action is a
   plain verb (「簽署」「核准」), with no Passkey mark and no prompt. Granting SSH or administration uses it only within
   10 minutes of the sign-in. Every machine the change is for must run hsulabd 0.1.10 or later
   (`MIN_SESSION_DAEMON`); an older daemon cannot verify it, so a Passkey signs instead.
2. **Passkey.** 「用 Passkey …」 with `PasskeyIcon`: one prompt. Adding a computer or a Passkey to the signing chain
   always takes this step (a chain link is permanent; a browser's authorization is not).
3. **Another device.** The quiet action 「用其他裝置核准」 sends the change to the person's other signed-in devices and
   `hsulab approve`. The waiting screen says 「在另一台裝置核准」, one line under it, and 「取消」. The approving device
   opens `/connect/approve/<id>`: the summary comes from the signed bytes themselves, 「核准」 signs with that device's
   own signer, and 「拒絕」 closes the request.

Never stack a re-check in front of a Passkey prompt that is itself the proof (NAS password, chain reset). A CLI sign-in
that adds the computer continues in the same tab (`/security/signing/link?key=…`); never send the person to a second page.

## 2. Nav bar and large title

- `PageHeader` (`apps/dashboard/src/components/page-layout.tsx`) is the nav bar of every page.
  - It shows the large title, an ⓘ for the description, a status, and actions on the title's line.
  - It never shows a paragraph under the title.
- Once the large title scrolls away, the compact title appears:
  - on phones and tablets (< 1024 px), in the shell's top bar;
  - on desktops, in a sticky 48 px bar the header draws over the page.
- The back link lives in the nav bar on phones: `‹ parent`. It is the page's parent crumb, for pages two or more levels deep. A product's own page has no back link.
- Wide screens (≥ 640 px) also show breadcrumbs above the title.
- Render `PageHeader` as a direct child of the page, so its sticky bar spans the whole page.
- Page actions:
  - a ⋯ menu (`DropdownMenu`) for settings of the view, such as 顯示最近使用;
  - an 編輯 or 新增 text button;
  - a form's 儲存 or 完成: `NavButton` (`type="submit"`, `form=` the form's id), bold, tinted;
  - no unlabeled switches or icons in the header.
- A sub-page's actions (分享, 新增) go in its first group's caption (`action`) or as an action row, not as a filled button floating above the content.
- Refresh is automatic: lists re-read on focus and on an interval. There is no refresh icon. A refetch shows a small spinner next to the title.

## 3. Groups and rows

Primitives: `apps/dashboard/src/components/inset-group.tsx`.

- `InsetGroup`
  - Props: `caption`, `info` (ⓘ right after the caption; only with a caption), `action`, `footnote`, `label`.
  - One surface (`bg-card`). It is edge to edge on phones, and inset and rounded from `sm` up. It has no border; hairlines separate the rows.
- `Row`: icon · label · value · chevron.
  - `href`: opens a page.
  - `onClick`: an action row. Add `action` for a tinted label (「新增 Passkey」), or `destructive` for red (「停用驗證器」).
  - Neither: a static value row.
  - `detail`: a short second line, only for lists of things (a device's last sign-in).
  - `trailing`: a switch or a `RowButton` (「登出」, 「連結」).
- `ToggleRow`: label · switch, for a setting that applies at once. The whole row toggles. A short second line (`detail`) only when the state needs one (「需要簽署」); the why goes behind the group's ⓘ.
- `FieldRow`: a form field as a row: label on the left, the control on the right (`insetControl`: no frame of its own). `stacked` puts the label above, for long text and pickers.
- `inset`: an `InsetGroup` inside a sheet or dialog is always rounded, never edge to edge.
- A list of people or grants is one group of `Row`s: avatar (`leading`) · name · one `detail` line joined with 「 · 」 (權限 · 期限 · 裝置) · a `RowButton` (「結束」). No chips stacked under a name.
- `Footnote`: one line under a group.
- `DrillList` (`components/drill-list.tsx`): a group of rows that each open a nested page, built on `Row`.

## 4. Sections with sub-pages: drill-in, tabs, split view

Primitive: `SectionLayout` (`apps/dashboard/src/components/section-layout.tsx`). Use it for every section with sub-pages: 帳號安全, 個人資料, hsulab-cli, Connect, a machine, an app, a route, a user, a mailbox, and the like.

| Width | Layout |
| --- | --- |
| < 768 px (phones) | **Drill-in**, iOS Settings style. The section's URL shows its header and a grouped list of sub-pages (icon, label, value, chevron). A sub-page slides in with `‹ section name` in the nav bar. |
| ≥ 768 px, up to five sub-pages that fit on one line | **Tabs**: one sticky row under the header. They never scroll sideways. |
| ≥ 768 px, six or more sub-pages (`SPLIT_VIEW_PAGES`), or tabs that do not fit | **Split view** (iPadOS Settings): a sticky list of the sub-pages beside the content. 帳號安全, a machine and a member are split views on iPad and desktop. |

- Every sub-page keeps its own URL. Deep links work, and browser back pops.
  - On phones, opening a sub-page from the list always pushes a history entry, even when the section's own router swaps pages in place (`onSelect`); the nav bar's ‹ pops it. `SectionLayout` does this, so a section never needs its own rule.
- `phoneRoot` says what the section's own URL shows on phones:
  - `"list"`: the list only;
  - `"content"`: the root page is itself the list, as with 帳號安全;
  - `"list+content"`: the list, then the root page, as with a machine's overview.
- Desktop tab switches do not slide. Only depth changes slide.

## 5. Sticky and scrolling

- The shell has one scroll container (`#app-scroll`). The top bar, the sidebar and the phone tab bar sit outside it, so the content can never move them.
- Sticky elements pin at `var(--sticky-top)`. It is `0` below 1024 px, and `3rem` (under the compact title bar) from 1024 px up. These elements stick:
  - the section tab row;
  - the split-view list;
  - `ListToolbar` (search, filter chips, sort);
  - long-list section captions, when useful.
- A sticky element must be a direct child of the page container, or it stops at its parent's end.
- Scroll containers use `overscroll-behavior: contain`. The scroll root reserves its scrollbar gutter, so the layout never jumps.
- Sideways rails (filter chips) use the `rail` utility (`styles/globals.css`):
  - `overflow-x: auto` and `overflow-y: hidden`;
  - `touch-action: pan-x` and `overscroll-behavior-x: contain`;
  - no scrollbar and no stray height.
- Views only enter (`components/view-transition.tsx`). A leaving copy is never kept: rapid taps once left a blank screen (`test/view-transition.browser.test.ts`).

## 6. Copy

| Kind | Rule | Good | Bad |
| --- | --- | --- | --- |
| Title | A noun, 2–6 characters | 驗證器 · 登入裝置 · 應用 | 驗證器與復原碼設定頁面 |
| Label | A few words | 剩餘 · 上次使用 | 目前剩下可以使用的復原碼數量 |
| Value | A few words or a number | 2 把 · 已開啟 · 未連結 | 已註冊 2 把，可用指紋、臉部或裝置密碼登入 |
| Footnote | One line per group, at most | 撤銷不會登出已登入的裝置。 | Two sentences explaining Passkeys |
| Explanation | Behind ⓘ (`InfoTip`), or dropped | ⓘ: 手機遺失時，用一組復原碼代替代碼。 | A paragraph under the title |
| Button | A verb | 新增 · 移除 · 登出 · 用 Passkey 核准 | 確定 · 好 · 點此繼續 |
| Error | What happened plus what to do, one line | 代碼不對，請輸入最新的一組。 | 發生錯誤。 |
| Ceremony | One sentence, one line | 建立簽名鏈 / 之後加入電腦或新裝置時，用這把 Passkey 核准。 | A warning paragraph, 「位置 第一把」, three explanatory lines |

Never:

- marketing tone, or "AI" phrasing (更安全、更便利地…, 讓你輕鬆…);
- a sentence that restates the title;
- a device sensor name. Say **Passkey**, not Touch ID, Face ID, Windows Hello or 指紋. A passkey's source is a short provider name such as 「iCloud 鑰匙圈」, never truncated mid-word.
- a sensor icon. Every Passkey (a row, a 「用 Passkey …」 button, a ceremony hero) uses `PasskeyIcon` (`components/passkey-icon.tsx`, a person with a key), never a fingerprint or a face.

Every explanation that matters still exists: it moves behind ⓘ. `InfoTip` opens by tap, click or keyboard.

Where the ⓘ goes:

- Always straight after a visible label's text, on the same line: a page title, a sub-page title, a group caption, a field label. Never alone on a row, never at the far edge.
- `InfoTip` brings its own spacing and centres itself on the line it sits in, at any text size; put it inline after the text, not in a flex row with a gap, and give it no extra margin or offset.
- A sub-page's explanation goes in `TabIntro`. On phones its ⓘ joins the sub-page's large title; on wider screens, where the tab or the split-view list is the only title, `TabIntro` shows the sub-page's name as a small heading with the ⓘ after it.
- A group without a caption has no ⓘ: give it a caption, move the explanation to the sub-page's ⓘ, or fold it into the group's one-line footnote.

## 7. Home

`/` is the 應用 launcher for everyone. Above the search, it shows a compact attention strip, only when something waits on the person:

- an access request to approve;
- a missing signing chain or Passkey;
- an expiring token.

Each item is one line that opens its fix, and can be dismissed. Dismissing lasts until the item's text changes.

Device setup (2026-12-03), in `features/device-setup/`:

- After the first sign-in on a device, 設定這台裝置 opens once as a ceremony: 加入主畫面, then 開啟通知. Steps already done are skipped. It never opens over a sign-in step, a ceremony or a dialog; it waits until they close.
- In LINE, Facebook, Instagram, Messenger or WeChat, it shows 用 Safari 開啟 (Android: 用 Chrome 開啟) and 複製連結 instead.
- Until the device is set up, the home page shows the card 完成這台裝置的設定 above the attention strip. The card reopens the screen. ✕ hides it on this device for 7 days.

## 8. Verification

Before a UI change is done:

- `bun run check` passes at the repo root.
- Check the dev mock (`apps/dashboard/src/features/connect/dev-mock/`) in a browser at four sizes:
  - **375 × 812 with touch emulation**;
  - **820 × 1180** (iPad portrait);
  - **1180 × 820** (iPad landscape);
  - **1440** (desktop).
- At each size, check:
  - scrolling moves only the content;
  - sticky bars stay put;
  - a chip rail cannot scroll vertically;
  - drill-in and back work, and deep links open the right sub-page;
  - ⓘ opens by tap and by keyboard;
  - reduced motion shows still states.
