# Portal console: structure and user flow (2026-12-02)

Approved by the user on 2026-12-02:
- The whole Portal gets one console structure, modeled on the *user flow* of Cloudflare, AWS and GCP consoles, not on their visual style.
- A top-left switcher separates **我的工作區** from **管理主控台**.
- Implement directly, then send screenshots.

The visual language stays as it is: no frames, full-bleed on phones, zh-Hant, CeremonyLayer for signing and confirmation steps. See ../../AGENTS.md, ../../UI_STACK.md and CODING_STYLE.md.

## 1. Two contexts

| | 我的工作區 (everyone) | 管理主控台 (admins only) |
|---|---|---|
| URL root | `/` … (unchanged member paths) | `/admin/…` |
| Shows | what *I* own, use or was given | every member's resources, lab-wide settings |
| Switcher | top-left, under the brand: 「我的工作區 ▾」 | same control reads 「管理主控台」; a thin accent bar on the shell top edge plus the label make the mode obvious |

- **The switcher.** It is a menu: 我的工作區 / 管理主控台, each with a one-line description. Non-admins don't see it at all; they get a plain label.
  - Switching keeps you on the equivalent page when one exists (my machines ↔ all machines, my routes ↔ all routes, my apps ↔ app catalog). Otherwise it lands on that context's overview.
  - The last-used context is remembered locally.
- **Data scope.** An admin in 我的工作區 sees only their own resources, exactly like a member. Lab-wide lists, including Connect's 「全部」 tab, live only in 管理主控台.

## 2. Navigation hierarchy (sidebar)

Sidebar entries are grouped by product. A product with sub-pages expands in place: one level of children shows under the active product. Phones keep the bottom tab bar for the top 4–5 entries plus 「更多」.

**我的工作區**
- 總覽 `/` — new home page, see §5
- 應用 `/apps` — the launcher
- 收件匣 `/mailbox` (with 通知 under it)
- 實驗室服務
  - 我的應用 `/services/apps` (the apps I own; today's /admin/apps as seen by members)
  - 應用路由 `/services/routes`
  - HsuLab Connect `/connect` → 機器 · 分享給我 · 存取請求 · 簽名裝置
- 帳號
  - 個人資料 `/account` · 通知設定 · NAS 帳號
  - 帳號安全 `/security` → Passkey · 驗證器 · 連結帳號 · 登入裝置 · 存取權杖 · 簽名裝置
  - hsulab-cli `/cli` → 裝置
- 服務狀態 `/status`

**管理主控台**
- 總覽 `/admin` — health, firing alerts, pending approvals, sync problems, recent audit
- 成員 `/admin/users`
- 應用目錄 `/admin/apps` (all apps) · 應用路由 `/admin/routes` (all routes, networks)
- HsuLab Connect `/admin/connect` → 所有機器 · 存取請求 · 稽核
- 信箱管理 `/admin/mailboxes` · NAS 帳號 `/admin/nas`
- 存取權杖 `/admin/tokens` · 同步中心 `/admin/sync` · 稽核紀錄 `/admin/audit`
- 系統設定 `/admin/system` · 服務狀態 `/status`

Old paths that change get a client-side redirect: `/admin/apps` and `/admin/routes` for members go to `/services/...`. The site isn't live yet, so no other legacy handling is needed.

## 3. Page anatomy (every page)

1. **Breadcrumbs** at the top: 管理主控台 › HsuLab Connect › 機器 › gpu-01. Every crumb is a link and replaces ad-hoc back arrows; ceremony screens are exempt. On phones only the parent crumb shows, as a back link.
2. **Page header**: title, one-line description, then primary and secondary actions on the right (phones: below). Resource pages add a status pill and a copyable id or name.
3. **Resource detail**: a secondary nav. On desktop it is a horizontal tab row under the header (Cloudflare zone, GCP resource style); on phones it scrolls horizontally. Each tab is a URL.
4. **Lists** are tables or rows with:
   - search, filter chips and sort;
   - state kept in the URL query, so it's shareable and survives back;
   - empty states that explain and offer the create action;
   - row click opens the detail page; row actions sit in a trailing ⋯ menu;
   - bulk select only where bulk actions exist.
5. **Create flows** are steppers (step list, then review, then create), ending on the new resource's page. Prerequisites are checked and fixed inline (memory: proactive UX).
6. **Activity**: each resource has an 活動 tab drawn from audit or Connect history.

## 4. Speed

- **Tabs and switching never show a full reload.**
  - Lists keep the previous data while refetching (`placeholderData: keepPreviousData`, `staleTime` ≥ 30 s).
  - Sibling scopes are derived from one query when the API allows; otherwise they are prefetched on hover or focus.
  - The page shell, header and tabs stay mounted; only the content area changes.
- No view-transition slide between tabs of the same page; slide only on depth changes.
- Show a skeleton only on a first-ever load. A refetch shows a small spinner in the header.

## 5. Overviews

- **我的總覽**
  - quick launch of pinned or recent apps;
  - my machines with online state;
  - things waiting on me: access requests to approve, invitations, signing-device setup if missing, passkey missing, expiring tokens;
  - unread notifications;
  - service health summary.
- **管理總覽**
  - firing system alerts;
  - pending account requests;
  - routes or gateways out of sync;
  - backup age, certificate expiry and the release version (from status);
  - members without a passkey;
  - the latest audit events.

Each item links to the page where it is fixed.

## 6. Global

- **⌘K / Ctrl-K command palette**, also opened by a search button in the sidebar. It searches pages, apps, machines, routes and, for admins in the console, users, and has actions such as 「加入機器」 and 「新增路由」.
- The **notifications bell** stays; **account menu** at the sidebar bottom: 個人資料, 帳號安全, 登出, and for admins the context switch again.
