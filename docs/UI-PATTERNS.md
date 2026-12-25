# Portal UI patterns (canonical, 2026-12-02)

> Read [hsulab-ui's DESIGN.md](https://github.com/ncku-hsulab/hsulab-ui/blob/main/DESIGN.md) first: the design language (principles, tokens, type, motion, copy) that these templates apply. The components named here come from `@ncku-hsulab/ui` (repo `ncku-hsulab/hsulab-ui`, pinned in `apps/dashboard/package.json`; 2026-12-06); `@ncku-hsulab/ui/list` means `import … from "@ncku-hsulab/ui/list"`. Change a component there, publish a version, then bump the pin; never copy one back into Portal. When this file and DESIGN.md disagree, DESIGN.md wins.

The Portal looks and behaves like an app, not a web page. This file is the standard every page in 我的工作區 and 管理主控台 follows. It replaces ad-hoc layouts: pages compose the primitives below instead of hand-rolling headers, paragraphs and lists. Structure (contexts, sidebar, routes) is in [CONSOLE-IA.md](CONSOLE-IA.md); the shared rules are in `../AGENTS.md`, `devtools/UI_STACK.md` and `devtools/CODING_STYLE.md`.

Standing rules still apply: no extra borders or frames; groups are inset cards at every width (only editors and calendars run full-bleed on phones); zh-Hant only; deletion is never blocked; fix prerequisites inline; every motion has a still form under `prefers-reduced-motion`.

## 1. Page templates

Every page is one of these. If a page mixes two, split it (a drill-in or a separate page).

| Template                 | Use for                                     | Shape                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **a. List**              | 應用, 機器, 成員, 路由, 權杖, 稽核          | Large title (collapses into the nav bar on scroll) · optional sticky search/filter bar · rows in inset groups                                                                                                                                                                                                              |
| **b. Detail / settings** | 帳號安全, 驗證器, a machine, an app, a user | Large title · inset grouped sections, each with a short caption and at most one footnote line · row = icon · label · value · chevron or switch                                                                                                                                                                             |
| **c. Form / edit**       | rename, new 自架服務, new token             | Large title · grouped fields (`FieldRow`) · Save/Done on the title's line (`NavButton`, or `SaveBar`, which also puts its button there); a form that ends in one action that is not a save (送出移交) uses `FormAction`, a filled primary button that fades when disabled, never a row in a group. Exception: a step flow's pair (上一步 · 下一步) does not fit a phone's top bar beside the title, so below 1024 px `SaveBar` keeps the pair at the bottom of the form (2026-12-04) |
| **d. Ceremony**          | sign, approve, create a chain, reset        | Full screen, no shell nav · one hero · one sentence (title) · at most one short line · one primary action · quiet exits · built from `@ncku-hsulab/ui/full-screen` only (see below)                                                                                                                                        |
| **e. Empty state**       | any list with nothing in it                 | One line · at most one action                                                                                                                                                                                                                                                                                              |

Different kinds of item never stack on one long page: they go in separate groups, or one level down.

### Full-screen screens (`@ncku-hsulab/ui/full-screen`, 2026-12-09)

Every full-screen screen (ceremonies, step-up, consent, device approval, results, the terminal's states, the
sign-in welcome) is built from one module; no feature draws its own `fixed inset-0` layer.

- `Ceremony` (hero, title, one line, one primary action, quiet actions, waiting and done states) and `FullScreen`
  (a result or problem with content of its own). The host decides where it sits: its own layer (default),
  `CeremonyOverlay` (a dialog over the page), `CeremonyRoute` (a route of several steps, one layer) or
  `CeremonyInline` (inside another surface: the terminal under its bar).
- The way out is the ✕ at the top trailing corner, always the same place (`CloseButton`), labelled by the screen
  (取消, 返回, 稍後再說, 關閉); Esc does the same. Never repeat it as a quiet action.
- Enter and exit are the module's: a fade in, the still copy fading out over the page, the same for cancel and
  close. Reduced motion is still. Done uses `SuccessMark` (a drawn check with a spring settle).
- Content is centred; a `Notice` inside centres itself (`NoticeAlign`).
- `FullScreenProvider` (in `main.tsx`) supplies the backdrop and what may be clicked through.
- Signing never dead-ends: when the Passkey used does not sign, the screen offers every signer Passkey (the browser's
  sheet lists them all, and another device by QR: allow lists include `hybrid`), 「用其他裝置核准」 and
  「開啟這把 Passkey 的簽署」. After adding a Passkey, the done step offers 開啟簽署 · 之後再說.

### Waiting, leaving and comparing (Connect, 2026-12-24)

- A ceremony says 「已加入」 or 「已生效」 only once the other side reports it. Signing 加入機器 leads to
  「回到終端機完成」 with a pending action; it turns to 「gpu1 已加入」 when the machine first comes online. ✕ leaves
  while waiting, and the machine's 概覽 shows 「等待加入」 with the same words, and no 「連線」 yet, until then. Inside another
  flow, `onAdded` fires only when the words agree.
- 「已加入」 is not the end while nobody can connect: its action is 「決定誰可以連線」 (`machines/first-access.tsx`), the
  review of what Connect proposes (我的其他機器, removable). A lab machine starts with nobody, so it opens the share form.
  ✕ leaves, and 概覽 › 連線 has the same row. Inside another flow (`onAdded`) it returns to the flow, whose own last sheet
  signs what is needed. A machine picked there before its terminal is answered reads 「等待加入」 with the words, not 離線.
- An enrollment code lasts 10 minutes (`enroll/code-life.ts`). Connect alone decides that it ended: while nothing is
  signed the page reads the code again every 20 s, and one it no longer finds stops every step with 「代碼已過期」 and the
  command for a new one. A refused signature (`enrollment_expired`) says the same. The time shown uses Connect's clock at
  both ends and counts elapsed time only, so this computer's clock never matters; without `expiresAt` it only says 「10 分鐘內有效」.
- Another type is another read of the same code. The last good one stays meanwhile and when the read fails, with one
  line on that step. Only the machine key whose words were compared is ever signed.
- A list of people in a signing text is one line with their number, and the names one press away (`SignerNames`).
- Two word checks have two names: 「機器的 6 個字」 (is this the machine?) and 「你的 6 個字」 (does the machine know it
  is you?; 「管理員的 6 個字」 for a lab machine). The reason is behind the name's ⓘ (`enroll/join-words.tsx`).
- On a compare step ✕ is 「稍後再說」 and only leaves; the code stays valid. Only the quiet action 「不一樣」 opens the
  warning (`SignStage`'s `quiet`).
- 開啟簽署 is the one verb for the first signing setup. When another Passkey prompt follows, `ChainBootstrap`'s `next`
  says so before the first one.

### What is missing is fixed where it is missing (Connect, 2026-12-24)

- 請求存取 opens from `useRequestSheet().ask(machine, draft)` on every page: `newDraft` (what is not held yet),
  `sshDraft`, `extendDraft` (延長使用時間: only later ends) and `repeatDraft` (重新請求). Services are asked for one computer
  that joined Connect, by its machine key: a port never opens to a CLI key. Without one the sheet starts with the way to
  it (加入你的電腦, or deciding who may connect) and picks the computer up by itself. SSH names no computer.
- Answering a request (`requests/approve-ceremony.tsx`): services are signed like a share, both documents in
  `AccessSheet`, for that computer and with one end (`approveEdit`). When it asks only for what the person already has, the
  ports that computer has come along. The end counts from Connect's clock (the draft's `issuedAt`). A request that ended
  or was answered elsewhere meanwhile closes the sheet, and the page shows its state. SSH opens the share form with what was asked (「用分享開放」): Connect binds an approved
  grant to a key that no login uses.
- What an answered request gives is derived (`requests/answer.ts`), never taken from 「已核准」. The approver sees
  「還差一步」 with 「完成核准」, also on the person's page in 分享; the requester reads 「可以使用」 only when something is open
  to the computer that asked, else what is missing and who it waits for.
- A share bound to one computer says 「只限 MacBook Pro」: extending a share made for every computer adds one for the
  chosen computer, and the older share keeps its own row.
- A list that could not be read is never shown as empty: it shows the retry row only.
- 從電腦連線 shows at most one missing thing with its action, or who it waits for (`machines/ssh-connect.tsx`). The
  commands are there only for the owner of a personal machine: hsulabd takes SSH over the network from nobody else, so
  everyone else is told that the terminal opens in the browser.
- **服務** (`connect/services/`) lists every service the person can use, on their own machines and on shared ones, by
  machine. A port is named by one table (`services/types.ts`, the same keys as hsulab-cli): 「SMB」, never 「TCP 445」 as
  the name. A row has one action: 開啟, 終端機 or 複製. The same rows are on a machine's 概覽 and in the sheet the map opens.
  A service without a page of its own opens in that sheet.
- The share form's 「新增服務」 declares the service on the machine in the same signing (`Share.declare`), and the review
  names both. Answering a request never offers it. Stopping a share leaves the service.
- **網路** is drawn from the person's side: their computers in the middle, the machines they can use lit with what they
  can use there, everyone else's quiet below. Lines go only from their computers. The machines are plain lists of
  buttons laid out by CSS; the lines are measured from them and hidden from screen readers.
- **檢查存取** (console) answers from what Connect resolved and says 「無法確認」 or 「期限不明」 where an administrator cannot
  read the rules. It never guesses.
- A new name is signed again before the machine is reachable: renaming opens 重新確認連線 at once, and until it is signed
  that row is first on 概覽 and 分享. The same row appears once the key that signed the rules is revoked.
- Whatever revokes a signer (停止簽署, 移除, 撤銷 Passkey) lists 「需要重新確認的機器」 first, each linking to its machine.
- Only a Passkey ends a Passkey or the chain root; this browser's key ends the others. Each press opens one prompt, the
  button counts 1／3, 2／3, and nothing is sent before the last one. Cancelling keeps what is confirmed.
- While a removed Passkey is not stopped, 重新確認連線 on a machine leads to the Passkey page first.
- A Passkey never confirms its own end. When it is the only one that signs, 停止簽署 opens 「先準備另一把 Passkey」, whose
  button adds one or turns on another's signing.
- 撤銷 is never refused, and a removed Passkey signs nothing new. When another Passkey can confirm it, 撤銷 also stops what
  this one signed. Otherwise, or when stopping fails, it removes the Passkey alone and says which of the two it was and
  what to do next. Its connections then stay valid, and 「已撤銷，機器仍會連線」 lists it with 停止.
- 開啟簽署 joins the Passkey to the chain. When Connect answers `chain_root_unbound`, no machine would accept it, so the
  restart step (`RestartSigningStep`) opens instead.
- A page adds a Passkey with `useAddPasskey` (`features/account/lib/add-passkey.ts`) only, so each one also joins the chain.
- Network words: 「連線」, 「可以連到／不能連到」, 「還不能連線」, 「對外網址」, 「經由 HsuLab 轉送」. Never Mesh, 規則 or 中繼 on
  these pages.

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

**A Passkey is a prerequisite solved in place.** Anything only a Passkey may sign (a Mesh policy, a machine group)
sits behind `PasskeyGate` (`connect/signing/passkey-gate.tsx`): without a chain it is set up there and the task goes
on; when only computers sign, one action opens the Passkey page in a new tab and the task goes on by itself. No text
sends the person to a page by name.

**Two documents, one review (2026-12-24).** Who may reach a machine is in two signed documents: the machine policy (who
sees it and logs in, which services exist) and the Mesh policy (which ports open for whom). A page never asks for them
one by one. It describes the change as an `AccessEdit` (`connect/machines/share.ts`), `planAccess` prepares what each
document lacks, and `AccessSheet` is the one sheet that signs them. `useAccessEdit` runs an edit from any page;
`useUrlAccess` (`connect/machines/use-url-access.tsx`) does so for 「允許使用對外網址」: a new or moved URL, a service's
switch and 還差一步.

- It opens only when something is missing. Everything both documents allow is on screen before the first signature,
  with every rule already there; a machine's first Mesh version says that it joins and offers 「我的其他機器」.
- Each press starts at most one Passkey prompt, before anything is awaited (Safari). This browser's key covers the
  machine policy when it may; otherwise the button counts 1／2 and 2／2.
- Nothing is sent until every signature is there, the machine policy first. Cancelling changes nothing; a conflict
  reads both again and shows only what is left.

**誰可以使用** (分享, 2026-12-24) is one list: one row per person or role, whichever document gives them something
(`mergeAccess`). One 「分享」 (`ShareForm`) both makes and edits a share: who, what (services by name, SSH, 進階 for raw
ports), until when. What it needs on the machine, such as SSH turned on, is a switch in the form and is signed with it.

- A share is one grant with one ID and one end in both documents, so 「停止分享」 ends all of it without a signature.
  Only a port rule from before that has no such grant asks for a Passkey, and the confirmation says so.
  After the stops the rules are read again; whatever is left is signed away or named, never passed over. Access of
  another kind (a role, a group, being a signer) is named in the confirmation.
- The form opens only once everything the share gives is known. Edited from half of it, a share would lose its ports or
  outlast its end.
- A login turned off without a signature (停用 SSH 登入) stays off: later versions are signed without it.
- A row's page (`…/access/<id>`) is the person's only page, opened from 分享 and from 可登入的人: what they may use, how
  they log in, until when, 停止分享.
- 「尚未完成」 is derived from the two documents, never stored. 「完成」 signs only what is missing, and opens the form
  only when something has to be chosen.
- 所有服務 is a choice of its own. Picking every service one by one does not include the ones added later.
- 我的其他機器, machine groups and the URL gateway's ports are under 進階; they are not people.
- The review names everything the version gives: an edited share in full, and, when SSH is turned back on, everyone who
  can log in again. Shares that already ended are dropped from the next version, and the review lists them.
- 「終端機」 opens only as an account the machine allows for it. 終端機帳號 on SSH 與終端機 has those switches; sharing SSH
  or changing a login adds the account in the same signature. Where it is not known whether the account is allowed, the page claims nothing.

**還差一步** is derived (`urlState`), never stored: Connect's machine and network, and the route's own path. It shows
only when the URL cannot open: the relay is the only way in and is not allowed (the action opens the sheet), or the
machine no longer has the service (the action opens 目的服務). A route that also has a direct address may work, so it
reads 「已生效 · 只靠直連」 and its page offers 「允許經中繼連線」 quietly; what Connect has not said yet shows nothing.

Never stack a re-check in front of a Passkey prompt that is itself the proof (NAS password, chain reset). A CLI sign-in
that adds the computer continues in the same tab (`/security/signing/link?key=…`); never send the person to a second page.

## 2. Nav bar and large title

One component system, SwiftUI style (2026-12-04): `PageHeader`, `ListToolbar`, and the list family (`Section` and its rows). Their spacing and type come from one file, `@ncku-hsulab/ui/tokens`, so a change there moves every page. Feature code composes these components; it does not draw its own header, toolbar, group surface, row, hairline or ⓘ.

### PageHeader (`@ncku-hsulab/ui/page-header`, also exported from `page-layout`)

| Prop            | Use                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`         | 2–6 characters. `navTitle` when the title is not plain text.                                                                                                                                                                                                                                                                                                                                     |
| `phoneTitle`    | Phones and tablets (< 1024 px). `"bar"` (default): the title sits in the top bar from the first frame and the content starts right under it: lists and tools (應用, 收件匣, 我的應用, 應用路由, 通知, 成員, 信箱管理, 權杖, a route's or a machine's sub-pages). `"large"`: an iOS large title that moves into the bar once it scrolls away: landing pages (HsuLab Connect, 帳號安全, 個人設定). |
| `info`          | The ⓘ after the title. Never a paragraph under it. With `"bar"`, the ⓘ follows the title in the top bar.                                                                                                                                                                                                                                                                                         |
| `actions`       | Page actions as icons at the nav bar's trailing edge (2026-12-06): `NavAddButton` (＋, accent tint, no fill, named for what it adds: 「新增成員」) and `NavMoreMenu` (⋯). An action whose ＋ alone is not clear is a `NavButton` with `icon` and `collapse`: words from 640 px, the icon alone on phones (Connect's 「加入機器」, a machine's 「終端機」). Below 1024 px they move into the top bar beside the bell, for every `phoneTitle`. On desktops they end the title's first line (at most `max-w-3xl` wide) and ride in the compact bar once the title collapses.         |
| `status`        | A pill beside the title.                                                                                                                                                                                                                                                                                                                                                                         |
| `subtitle`      | One short line under the title (kind · host · owner).                                                                                                                                                                                                                                                                                                                                            |
| `copyId`        | `{ value, label }`: an ID to copy, in mono.                                                                                                                                                                                                                                                                                                                                                      |
| `refreshing`    | A background read: a small spinner in a space kept for it, so nothing moves.                                                                                                                                                                                                                                                                                                                     |
| `breadcrumbs`   | Shown above the title from `sm` up (`"large"`) or from `lg` up (`"bar"`); on phones the back link is the parent crumb.                                                                                                                                                                                                                                                                           |
| `size="medium"` | A smaller title, for a page beside a list (a mail folder).                                                                                                                                                                                                                                                                                                                                       |

- The header is 16 px (20 px on desktops) above the content (`headerGap`).
- Phones with a pinned title never leave loose lines on the page background: `status`, `subtitle` and `copyId` sit on one **summary card** (the section surface), with the actions at its top right. A page's own status lines are rows in a `Section`, or a Section's `footer` when all is well.
- The top bar's title is centred when it fits between the leading and trailing items; otherwise it starts right after the leading item and truncates before the trailing ones.
- Once the large title scrolls away, the compact title appears: on phones and tablets in the shell's top bar; on desktops in a sticky 48 px bar the header draws over the page. A title inside a fixed pane (the desktop mailbox) never scrolls away and never collapses.
- **Back (2026-12-09).** Every page two or more levels deep has `‹ parent` at every width, from one rule (`parentOf` the header's breadcrumbs, or its section's). A product's own page has no back link.
  - Below 1024 px it lives in the shell's nav bar.
  - From 1024 px, `PageHeader` draws it at the start of the breadcrumbs' line, and at the start of the compact bar once the title has scrolled away.
  - A page below a section's tab, shown in the section's pane (§4), has it at the top of the pane instead: `‹ tab` over the page's small title.
  - A double click on ‹ goes back one level.
- Render `PageHeader` as a direct child of the page, so its sticky bar spans the whole page.
- Page actions (`@ncku-hsulab/ui/nav-actions`, 2026-12-06):
  - ＋ `NavAddButton` for the page's one 新增; ⋯ `NavMoreMenu` for settings of the view (顯示最近使用) and rarer actions;
  - a form's 儲存 or 完成: `NavButton` (`type="submit"`, `form=` the form's id), bold, tinted, or `SaveBar`;
  - no floating action button, no filled or text buttons beside the title, no unlabeled switches.
- A sub-page's actions (分享, 新增) go in its first section's caption (`action`, `GroupAction`), in `TabIntro`'s `actions`, or as an `ActionRow`; never a filled button floating above the content.
- Refresh is automatic: lists re-read on focus and on an interval. There is no refresh button.

### ListToolbar (`@ncku-hsulab/ui/list-toolbar`, 2026-12-06)

The sticky block above a list, top to bottom:

- **Search** on its own full-width row under the title. The filter icon sits inside the field at its trailing end, with a small count badge while filters are on. A list without search shows the filter icon alone at the end of the row.
- **Scopes** (`scopes`): 2–4 primary scopes (目前 / 已下架, 收件匣 / 封存) as a `Segmented` on their own row, stretched on phones, natural width from `sm` up. More choices than that are a filter.
- **Tokens**: only while a filter is on, one sideways line of removable tokens (× clears one). `chips` adds filters set elsewhere (a link), counted with the rest.
- `filters`: groups (`label`, `options`, `value`, `onChange`); the first option means "no filter". `sort`: the order. Both open from the filter icon: a bottom sheet on phones, a popover from `sm` up, as `ChoiceRows` in `Section`s, with 重設 and 完成.
- Page actions never go in the toolbar (they are in the nav bar). No refresh button, no second row of menus.

### Segmented (`@ncku-hsulab/ui/segmented`, 2026-12-06)

One pill slides under the chosen segment on a Motion spring; a second tap mid-way turns it from where it is, and under reduced motion it jumps. `size`: `md` 36 px, `sm` 28 px (beside a section caption); the tap area is at least 44 px tall. Arrow keys, Home and End move the choice; the focused segment shows a ring. `kind="tabs"` links each segment to its panel (`segmentedPanelId`). `stretch` shares the line equally. Labels never shift width when chosen.

**Sticky bars bleed (2026-12-04).** The desktop compact title bar, a list's toolbar and a section's tab row keep their contents on the page's column, but their backdrop (translucent, blurred) and hairline span the whole area they pin in: the content area from the sidebar edge to the window edge, or a split view's own pane (`data-bleed-area`). They draw it with `Bleed` (`@ncku-hsulab/ui/bleed`); pages never style a sticky bar's background themselves. The compact bar's refresh spinner sits after the title, outside its box, so the centred title never moves.

### 2a. Phone tab bar (2026-12-06)

Below 1024 px the shell's bottom bar has four tabs, then 「更多」 (`app/tab-bar.ts`, `app/components/mobile-nav.tsx`).

- **Default order**, by priority: 我的工作區 個人 · 應用 · 信箱 · Connect; 管理主控台 總覽 · 成員 · 目錄 · Connect. A page the person cannot open (Connect not answering) is replaced by the next one in `tabPriority`, so the bar always has four.
- **個人** (`/account`) also stands for 帳號安全 (`tabHolds`): the tab stays selected on `/security/**`, and the 個人 list on phones has a 帳號安全 row. 帳號安全 is never a tab of its own.
- **Each person chooses the four**, per context: 「更多」 › 編輯, or hold 「更多」. Edit mode is iOS Control Center style: the tabs with ⊖ and a ≡ handle (drag, or ↑ ↓ on the focused handle, announced), the other pages with ⊕, and 回復預設順序. 完成 saves; fewer than four fill up from the default order.
- **Stored on the account** (`User.workspaceTabs`, `consoleTabs`), written by `PUT /api/v1/me/tab-bar`, which accepts only the tab IDs in the contract (four different ones, or none for the default; the console's only for administrators). `GET /api/v1/me` carries `tabBar`, and the dashboard renders nothing but the sign-in check until `/me` answers (after a sign-in it reads `/me` once more), so the bar is the person's own from its first frame: no default that then jumps, and no local copy to reconcile.
- Anything held for a long press is a button, never a link (iOS would open its link preview), with `select-none` and `-webkit-touch-callout: none`, and is timed with pointer events.
- 「更多」 is a sheet of inset groups (the sidebar's groups, without the pages already in the bar), any number of rows reads evenly. It never repeats a grid.

## 3. Lists, sections and rows

`@ncku-hsulab/ui/list`:

```tsx
<Section caption="登入方式" info="…" footer="撤銷後，下次登入會再徵求同意。" action={<GroupAction …>新增</GroupAction>}>
  <NavigationRow href="/security/passkeys" icon={KeyRound} title="Passkey" value="2 把" />
  <ValueRow label="上次登入" value="今天 09:12" />
  <ToggleRow label="新登入通知" checked={on} onChange={setOn} info="…" />
  <CopyRow label="Client ID" value={clientId} />
  <ActionRow icon={LogOut} label="登出所有裝置" destructive onClick={…} />
</Section>
```

- `Section`: `caption`, `info` (ⓘ after the caption; only with a caption), `action`, `footer` (one line), `label` (accessible name without a caption), `inset` (always rounded: sheets and dialogs). One surface (`bg-card`, `group-surface`), inset and rounded at every width like iOS 26 Settings: 16 px from the screen edge on phones, a large continuous corner (`corner-shape: squircle` where supported, a plain radius elsewhere), no border; hairlines run between rows. The page background is the grouped background: groups are separated by spacing only, never by bands. Captions and footnotes start at the rows' text (`px-4`). An element that cannot be a Section (a virtual list) uses `sectionSurface`. `List` optionally wraps a page of sections.
- Every row is ≥ 44 px (48 px on touch), takes `info` for its ⓘ, and adapts on its own:
  - The trailing controls and the chevron never wrap: they stay at the row's end, centred on the row. A long text value (`stack`) moves under the label on phones; otherwise the value truncates (2026-12-06).
  - `NavigationRow`: opens a page. `icon` or `leading`, `title`, `badges` (chips after the title), `subtitle`, `value`, chevron. Lists of things (apps, routes, tokens, mailboxes) are NavigationRows in a Section, never loose on the background.
  - `ProfileRow`: a person or account: `avatar`, `name`, `badges`, `subtitle`, link or `trailing` `RowButton`.
  - `ValueRow`: label · value to read. A long text value goes under the label on phones (`stack`); `mono` for addresses.
  - `CopyRow`: label · value; the value copies with one ✓ 已複製, the same everywhere.
  - `ToggleRow`: label · switch, for a setting that applies at once. `detail` only when the state needs one.
  - `ChoiceRows` (`@ncku-hsulab/ui/choice-rows`) / `ChoiceRow`: one choice of a few, check mark on the chosen one. `CheckRows`: several.
  - `ActionRow`: a tinted action, or red with `destructive`.
  - `FieldRow`: a form field as a row (`insetControl` on the control; `stacked` for long text).
  - `RowButton`: a text button at a row's end (「登出」). `Row` is the shared base; prefer the named variants.
- `inset` is deprecated: every `Section` is inset now (2026-12-07). Remove it from callers.
- `DrillList` (`@ncku-hsulab/ui/drill-list`): rows that each open a nested page.
- `SwipeRow` (`@ncku-hsulab/ui/swipe-row`, 2026-12-06): a row that can be deleted, the iOS Mail way; wrap a `NavigationRow as="div"`. Built on Motion's drag (`drag="x"`, `dragDirectionLock`, started only by a touch through `useDragControls`), the row's `x` a motion value, so a drag only changes a transform.
  - Touch: the row follows the finger 1:1 and stays opaque (its tints are mixed into `--card`, never translucent). The actions ride on its trailing edge, so 刪除 grows with the drag. Past closed a rubber band. On release `settle()` decides by distance and speed: past 60 % of the row (or flung hard past the buttons) 刪除 runs, with a tick (`navigator.vibrate` where there is one) and a pulse at the point it arms; else it springs open (88 px a button) or closed. The axis locks on the first move and the row is `touch-action: pan-y`, so vertical scrolling is never taken.
  - One row open at a time; a tap anywhere else or 編輯 closes it; a tap on an open row only closes it, except on a revealed button, which runs it.
  - Deleting, two modes (0.1.4):
    - Undoable (no `confirmDelete`): the row slides out, closes its height, then calls `onDelete` (the list hides it and offers 復原; deletion is never blocked). Notifications use this.
    - Confirm first (`confirmDelete`, which opens the feature's `DeletionReview` and resolves true once deleted): a full swipe snaps the row closed, a tapped 刪除 stays revealed, and the trash button leaves it in place while the review asks; only after a yes does the row slide out and close, then `onDelete` lets the list drop it. Cancel keeps the row.
    - A list that keeps the row anyway gets it back once `onDelete` (awaited when it returns a promise) settles.
  - Mouse and keyboard: a trash button after the value on hover or focus (「刪除」 tooltip); on touch screens it stays for screen readers and shows when focused.
  - `actions`: more buttons beside 刪除 (left of it); a full swipe lets 刪除 cover them.
  - Reduced motion: the row still follows the finger (the person moves it), but settles, opens and deletes without animation.
- `DataTable` (`@ncku-hsulab/ui/data-table`, 2026-12-07): a log or table whose entries share fields (a machine's 活動, 稽核紀錄). `columns` (`width` a grid track, `align: "end"` for numbers, `muted`, `wrap`) is the one grid for the header and every row, all in one inset surface; the header can stick under the page's bars (`stickyTop`), and `DataTableGroup` labels (a day) sit on the same grid. Where the table is under 672 px wide (a container query: phones, a tablet's split view) it is a list: inset groups with captions, each `DataTableRow` its `compact` row (title, subtitle of the known facts, trailing time and number). An unknown value leaves its cell empty, never a lone 「—」; a session still open says 「進行中」. `ColumnsRow` / `ColumnsHeader` are superseded.
- `DataState` shows a loading section of placeholder rows, or the error with 再試一次. `EmptyState`: one line, `info`, at most one action.

### ⓘ

Only through `info` props: `PageHeader`, `TabIntro`, `Section`, every row, `FieldRow`, `Footnote`, `EditSheet`, `EmptyState`, `FlowDialog`. The ⓘ is sized from its label's font (at least 14 px), sits max(4 px, 0.2em) after the last character (4 px by body text, 6 px by a large title) and is centred on the label's line; its tap target is 44 px. `test/info-tip-usage.test.ts` fails when a feature file imports `InfoTip`.

### Page width (2026-12-06)

Every route takes one width from `src/app/page-width.ts` (`routeWidth`), applied by the shell's `ViewTransition`; pages never set their own `max-w-*`.

- **narrow** (`max-w-3xl`): settings, lists of rows, forms, 公告, 應用, hsulab-cli, 帳號安全, most of 管理主控台.
- **wide** (no cap): pages whose content benefits from width: 服務狀態, 收件匣, 稽核, 說明, the admin overview, and a Connect machine (usage charts, 活動 columns). Connect's list and add flow stay narrow.

### Floating surfaces (2026-12-06)

Dialog, AlertDialog, Popover, DropdownMenu, Select and Sheet share `@ncku-hsulab/ui/surface`: no border, soft radius, layered shadow, the same tinted backdrop, the same item padding, and motion that drops to a fade under reduced motion. Dialog titles are 17 px, descriptions 15 px, buttons pill-shaped at the end of the footer (stacked full-width on phones). Every overlay returns focus to what opened it, also when it was opened from a menu item (`useReturnFocus`, `rememberMenuTrigger`). `EditSheet` is a bottom sheet on phones and a centred sheet (`side="center"`) from 640 px. Pages do not restyle overlays.

**Keyboard avoidance** is a prop of `DialogContent` and `SheetContent`: `avoidKeyboard` (default `true`). On: when a phone's software keyboard opens, the surface moves up and shrinks to the space above it (`lib/keyboard-viewport`), for short sheets whose few fields must stay in view with their buttons (`EditSheet`, confirms, pickers). Off (`avoidKeyboard={false}`): the surface stays where it is and keeps its size; its scroll area pads by the keyboard's height (`--keyboard-inset`) so the focused field scrolls above the keyboard inside it. Use off for full-height task sheets, where moving the whole sheet would jump; today that is only `FlowDialog`.

**FlowDialog** (`@ncku-hsulab/ui/flow-dialog`, 新增應用) is a task of a few steps in one Dialog: centred, one fixed size for every step, from 640 px; a full-height bottom sheet below. Header: title with its ⓘ, optional actions, ✕. The body scrolls; the footer is filled by the current step through `FlowFooter`, or by a form's `SaveBar`, which moves its buttons there by itself. A step change scrolls to the top and moves focus to the dialog; only the new step fades in. Steps report unsaved input with `useFlowDialog().setDirty`; then ✕, Esc, a tap outside and the step's own way out (`leave`) ask 「放棄已填的內容？」 first. Sections inside are inset (`InsetSections`); a step list keeps to one line. What was picked in the first step is not asked again, and the next step starts from it (自架服務 through Connect: the machine and service, then the name; from a machine's 開放成網址 the machine is in the URL, and closing returns there). A URL per step only where the page already had one. A full-screen ceremony started inside it (Connect enrolment) is a `CeremonyOverlay`, a layer of the same stack, and returns focus into the step when it closes.

## 4. Sections with sub-pages: drill-in, tabs, split view

Primitive: `SectionLayout` (`@ncku-hsulab/ui/section-layout`). Use it for every section with sub-pages: 帳號安全, 個人設定, hsulab-cli, Connect, a machine, an app, a route, a user, a mailbox, and the like.

| Width                                                                         | Layout                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| < 768 px (phones)                                                             | **Drill-in**, iOS Settings style. The section's URL shows its header and a grouped list of sub-pages (icon, label, value, chevron). A sub-page slides in with `‹ section name` in the nav bar. |
| ≥ 768 px, up to five sub-pages that fit on one line                           | **Tabs**: one sticky row under the header. They never scroll sideways.                                                                                                                         |
| ≥ 768 px, six or more sub-pages (`SPLIT_VIEW_PAGES`), or tabs that do not fit | **Split view** (iPadOS Settings): a sticky list of the sub-pages beside the content. 帳號安全, a machine and a member are split views on iPad and desktop.                                     |

- Every sub-page keeps its own URL. Deep links work, and browser back pops.
  - On phones, opening a sub-page from the list always pushes a history entry, even when the section's own router swaps pages in place (`onSelect`); the nav bar's ‹ pops it. `SectionLayout` does this, so a section never needs its own rule.
- `phoneRoot` says what the section's own URL shows on phones:
  - `"list"`: the list only;
  - `"content"`: the root page is itself the list, as with 帳號安全;
  - `"list+content"`: the list, then the root page;
  - `"content+list"`: the root page, then the list under `listCaption`, as with a machine's 概覽 (usage and facts first, then 管理) (2026-12-06).
- A split view's list may say each sub-page's state: `summary` (one short line, e.g. 已公開 2 個, 1 個請求待核准) and `tone` per page. The root page then does not repeat those rows.
- Tabs and split-view items are siblings: the new sub-page rises in place. Only depth changes slide. One rule for every stage: DESIGN.md §7 of `@ncku-hsulab/ui` (2026-12-07).
- **A page below a tab (2026-12-09)** (a machine's SSH 與終端機 › 可登入的人, 分享 › one person, 分享 › 簽署紀錄, 對外網址 › one service; an app's 存取 › 訪客名單; 帳號安全 › Passkey › one Passkey, 登入裝置 › 全部登入裝置; a member's 概覽 › 使用者名稱; 個人設定's 通知設定 › 紀錄; NAS 帳號 › 設定 › 單一登入) is the section's `below` page, never a `NavLevel` over the whole section:
  - pass `below={{ key, depth }}` (or `belowPath(pathname, tab.href)` when the path names the page) and render the page, with its own `PageHeader` whose breadcrumbs end at it, as the children; `value` stays the tab it sits under;
  - phones (< 768 px): its own screen, sliding in over the tab, `‹ tab` in the nav bar;
  - from 768 px: the header and the tabs (or the split view's list) stay, the tab stays selected, and only the pane changes, sliding in. The page's `PageHeader` becomes the pane's heading: `‹ tab` (or the page it was opened from), then its title at `TabIntro` size, its ⓘ (its own or its `TabIntro`'s), status, subtitle and actions. Back pops to the tab where it was scrolled; browser back and forward work the same;
  - an object with its own header and tabs (a machine in Connect, a member, a token, a service in 服務狀態, a NAS account) is not a page below a tab: it opens as its own page, with `‹ parent` from the rule in §2. Ceremony screens (an access request, 核准新電腦) stay full screen.

### 4a. Panes: a tool that reads one item beside its list (2026-12-06)

收件匣 and 公告 are pages of this kind (macOS Mail, iPadOS split view); 公告 since 2026-12-06: its list, then the open post, each post keeping its URL (moving between posts replaces the entry). The open message is a URL too (`/mailbox/m/<id>`, 2026-12-07): opening one pushes it, so back returns to the list. From `PANES_QUERY` the shell fades these routes in (`viewportFixed`) because a transform would pin the fixed panes inside the page column; the reader pane is a stage of its own, where another item rises. It is not a `SectionLayout` split view: those are settings pages with one scroll and a page title.

- From 1024 px, `SplitPanes` (`@ncku-hsulab/ui/split-panes`) fills the window beside the Portal sidebar from the top edge. Only the panes scroll. There is no large title, no breadcrumbs and nothing above the panes but an optional banner.
- Each pane is a `Pane`, with one scheme for every split view:
  - a sidebar of places (mailboxes, folders) on the page's grey;
  - lists and readers on the card surface;
  - hairlines between them.
- Every pane starts with a bar of the same height (`paneBar`, 52 px), so the rows line up:
  - the first pane's bar holds the title as `PageHeader layout="pane"`: a small title, its ⓘ, an optional muted subtitle and the refresh spinner;
  - a list's bar holds its `ListToolbar placement="bar"` (not sticky, no backdrop of its own). Active filter chips add a line under it;
  - a reader draws its actions in the same bar, and an empty bar while nothing is open.
  - With two panes (1024–1279 px) the list's bar is the title and its search is a second fixed row (`subBar`).
- Nothing chosen: `PaneEmpty`, an icon and one line with the keyboard hint as a small caption.
- Below 1024 px (`PANES_QUERY`) the page is one list that drills into the reader (a `NavLevel`: a list page and its items). The shell's top bar holds the title.

## 5. Sticky and scrolling

- The shell has one scroll container (`#app-scroll`). The top bar, the sidebar and the phone tab bar sit outside it, so the content can never move them.
- Sticky elements pin at `var(--sticky-top)`. It is `0` below 1024 px, and `3rem` (under the compact title bar) from 1024 px up. These elements stick:
  - the section tab row;
  - the split-view list;
  - `ListToolbar` (search, 篩選, active filter chips, scopes);
  - long-list section captions, when useful.
- A sticky element must be a direct child of the page container, or it stops at its parent's end.
- Scroll containers use `overscroll-behavior: contain`.
- **Scroll indicator (2026-12-06).** `#app-scroll` and every `Pane` body hide the native scrollbar and draw `ScrollIndicator` (`@ncku-hsulab/ui/scroll-indicator`) instead, like iOS's scroll indicator insets: it runs only between the bars pinned at the top and bottom edges, never under them, while content still passes under a translucent bar. A pinned bar is anything marked `data-scroll-inset`; every `Bleed` backdrop is, so a new sticky bar with `Bleed` needs nothing more. A sticky bar without `Bleed` (a save bar, a pane's reader bar) adds the attribute. A bar set aside with `inert` (the desktop compact title before it shows) does not count.
  - Classic scrollbars (Windows, Linux, macOS "always show"): always shown, the thumb drags, a click beside it pages. Overlay scrollbars (macOS, iOS, Android): shown while scrolling or hovered, then fades. Touch never grabs it. No layout gutter either way.
  - Tests: `test/scroll-indicator.browser.test.ts`.
- Sideways rails (filter chips) use the `rail` utility (`styles/globals.css`):
  - `overflow-x: auto` and `overflow-y: hidden`;
  - `touch-action: pan-x` and `overscroll-behavior-x: contain`;
  - no scrollbar and no stray height.
- Views only enter (`@ncku-hsulab/ui/view-transition`). A leaving copy is never kept: rapid taps once left a blank screen (`test/view-transition.browser.test.ts`).

## 5a. Navigation: history, transitions, scroll (2026-12-06)

One module, `src/lib/navigation/`, owns the History API, whether a change of page animates, and scroll positions. Pages never call `history.pushState`, `history.back` or restore a scroll position themselves: the app's `navigate`, `useNestedPages` and `SectionLayout` go through it (`pushUrl`, `replaceUrl`, `appBack`). `installNavigation()` runs first in `main.tsx`.

- Every entry carries a key and its index in the session (`history.state.hsulabNav`), and the module keeps each entry's URL (sessionStorage), so it knows a back from a forward and what the previous page was.
- **What animates.** A push or replace (a tap, a link) animates as before. A traverse animates only when the app started it: the nav bar's ‹, a breadcrumb, a section's up (`navigate(href, { back: true })` pops when the previous entry is that page, else opens it). Any other traverse is the browser's or the system's: the iOS edge swipe (Safari and the home-screen app), Android's back gesture, the browser's back/forward buttons. The system has already shown its own transition, so the page appears still, where it was. `PopStateEvent.hasUAVisualTransition` (Safari 18, Chrome 118, Firefox 149) is a second veto, never required: no documentation says an iOS home-screen app sets it on a swipe.
- `ViewTransition` and the phone bar's back link read `useNavigationMotion()`; reduced motion is always still.
- **Route-driven chrome** (2026-12-09). One route table, `src/app/route-table.ts`, lists every page: its URL
  pattern, its title (a deep link's crumbs before any header has rendered) and its parent (a path pattern; left out
  when the URL says it: the nearest shorter URL that is a page; `null` for the top, under whichever context one is
  in). The shell builds the current URL's trail from it (`routeTrail`) and provides it (`RouteTrailProvider` from
  `@ncku-hsulab/ui/navigation/route-chrome`); breadcrumbs, the phone bar's ‹, the pane's ‹, `SectionLayout`'s
  crumbs, in-pane pushes and `document.title` all derive from it. Pages never pass `breadcrumbs`, `crumbs` or a
  back link. A page names only itself: its `PageHeader` (or `SectionLayout`) title names its URL, so a machine's
  name shows on the pages below it. A place that depends on the data (a machine shared with you sits under
  服務; an app's SSO pages sit under 存取 for a 自架服務) is named with
  `useRouteName(href, title, parentHref)`. A new page = one table entry. Tests: `test/route-table.test.ts` (every
  route has a title and a trail from its context; the shell routes match the navigation; no page writes its own
  crumbs or ‹).
- **The phone's back link** (2026-12-06) comes from one rule, never per page: the page header's breadcrumbs (or the section's), else the shell's trail, name the parent, the crumb before the page (`lib/navigation/parent.ts` `parentOf`); a context's home (我的工作區, 管理主控台) is never a parent. Without one, `fallbackParent` (`app/navigation.ts`) goes from a section a tab stands for to that tab (帳號安全 → 個人, `tabHolds`), and from a page below its route (an item, even one that failed to load) to the route. Tests: `test/phone-back.test.ts`.
- **Scroll memory.** `history.scrollRestoration = "manual"`. Positions are kept per entry for the shell's `#app-scroll` and every inner scroller marked `data-scroll-memory="<name>"` (each `Pane`'s body, by its label). A push starts at the top; a traverse puts each scroller back and holds the position on every frame until the page can show it and has stopped growing (a lazy chunk, rows that arrive after back), up to 3 s; any touch, wheel or key ends that. Positions survive a reload (sessionStorage).
- Long virtual lists also keep their measured row sizes per entry (`useRowSizes`), so they are as tall as before at once.
- Tests: `test/navigation-history.browser.test.ts` (browser back still and restored, the app's back animated, late content, forward).

## 5b. Native feel: selection, long press, taps (2026-12-06)

`styles/globals.css`, once for the whole app; pages add nothing but `data-selectable` where it is needed.

- **Selection.** Interface text is not selectable (`user-select: none` on `body`): labels, titles, rows and buttons behave like an app's. Selectable by default: `input`, `textarea`, `contenteditable` (the editor), `pre`, `code`, `kbd`, `samp`, anything `font-mono` (IDs, commands, addresses, keys, a token shown once: `CopyRow` and `CopyId` are mono), and `article` (說明 topics, an announcement). Other reading content opts in with `data-selectable` (a notification's message, a plain-text mail). Copy buttons keep working either way.
- **Long press on touch screens.** `@media (hover: none) and (pointer: coarse)`: links and buttons get `-webkit-touch-callout: none`, so holding one never opens iOS's link preview or callout; the app's own long presses (編輯分頁列 on 更多, the tab bar editor's handle) and swipe rows still work. Mice and trackpads keep the context menu, middle-click and ⌘/Ctrl-click.
- **Every navigation is a real `<a href>`** (`AppLink`, rows with `href`, a `SwipeRow`'s row), so a new tab works everywhere on desktop; `AppLink` leaves modified and middle clicks to the browser. Buttons are for actions (新增, a sheet), not for going to a page.
- **Taps.** No grey tap highlight (`-webkit-tap-highlight-color: transparent`); pressed states come from `:active` instead (rows tint, `Button` dims to 75 %, tab bar items to 60 %).

## 6. Copy

| Kind        | Rule                                    | Good                                                       | Bad                                                           |
| ----------- | --------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------- |
| Title       | A noun, 2–6 characters                  | 驗證器 · 登入裝置 · 應用                                   | 驗證器與復原碼設定頁面                                        |
| Label       | A few words                             | 剩餘 · 上次使用                                            | 目前剩下可以使用的復原碼數量                                  |
| Value       | A few words or a number                 | 2 把 · 已開啟 · 未連結                                     | 已註冊 2 把，可用指紋、臉部或裝置密碼登入                     |
| Footnote    | One line per group, at most             | 撤銷後，下次登入會再徵求同意。                             | Two sentences explaining Passkeys                             |
| Explanation | Behind ⓘ (`InfoTip`), or dropped        | ⓘ: 手機遺失時，用一組復原碼代替代碼。                      | A paragraph under the title                                   |
| Button      | A verb                                  | 新增 · 移除 · 登出 · 用 Passkey 核准                       | 確定 · 好 · 點此繼續                                          |
| Error       | What happened plus what to do, one line | 代碼不對，請輸入最新的一組。                               | 發生錯誤。                                                    |
| Ceremony    | One sentence, one line                  | 建立簽名鏈 / 之後加入電腦或新裝置時，用這把 Passkey 核准。 | A warning paragraph, 「位置 第一把」, three explanatory lines |

Never:

- marketing tone, or "AI" phrasing (更安全、更便利地…, 讓你輕鬆…);
- a sentence that restates the title;
- a device sensor name. Say **Passkey**, not Touch ID, Face ID, Windows Hello or 指紋. A passkey's source is a short provider name such as 「iCloud 鑰匙圈」, never truncated mid-word.
- a sensor icon. Every Passkey (a row, a 「用 Passkey …」 button, a ceremony hero) uses `PasskeyIcon` (`@ncku-hsulab/ui/passkey-icon`, a person with a key), never a fingerprint or a face.

Every explanation that matters still exists: it moves behind ⓘ, which opens by tap, click or keyboard.

Where the ⓘ goes:

- Always straight after a visible label's text, on the same line: a page title, a sub-page title, a group caption, a field label. Never alone on a row, never at the far edge.
- Pages pass `info`; the component places the ⓘ (§3). Never import `InfoTip` in a feature.
- A sub-page's explanation goes in `TabIntro`'s `info`. On phones its ⓘ joins the page's title (large title or top bar); on wider screens, where the tab or the split-view list is the only title, `TabIntro` shows the sub-page's name as a small heading with the ⓘ after it.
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
- Check the dev mock (`apps/dashboard/dev-mock/`) in a browser at four sizes:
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
