import type { PageWidth } from "@ncku-hsulab/ui/tokens";
import type { RoutePath } from "./routes";

/**
 * Every page's width, decided once here (2026-12-06), never with a page's own max-width:
 *
 * - **narrow** (one centred column, `pageWidth.narrow`): forms, settings, reading and lists of
 *   plain rows.
 * - **wide** (the shell's whole content area): dashboards, charts, tables, split panes and
 *   sections whose content fills the width.
 *
 * A wide section may still put a view of plain rows in the narrow column, through
 * `ViewTransition width="narrow"` (Connect's machine list beside a machine's split view).
 */
export const routeWidth: Record<RoutePath, PageWidth> = {
  "/": "narrow",
  "/status": "wide",
  "/cli": "narrow",
  "/cli/devices": "narrow",
  "/mailbox": "wide",
  "/announcements": "narrow",
  "/account": "narrow",
  "/account/nas": "narrow",
  "/account/notifications": "narrow",
  "/account/apps": "narrow",
  "/notifications": "narrow",
  "/security": "narrow",
  "/security/passkeys": "narrow",
  "/security/authenticator": "narrow",
  "/security/linked": "narrow",
  "/security/sessions": "narrow",
  "/security/tokens": "narrow",
  "/security/cli-sessions": "narrow",
  "/services/apps": "narrow",
  "/admin": "wide",
  "/admin/users": "narrow",
  "/admin/apps": "narrow",
  // A machine is a split view with charts; the machine list narrows itself (connect-page).
  "/admin/connect": "wide",
  "/admin/mailboxes": "narrow",
  "/admin/system": "narrow",
  "/admin/nas": "narrow",
  "/admin/tokens": "narrow",
  "/admin/sync": "narrow",
  "/admin/audit": "wide",
  "/admin/notifications": "wide",
  "/docs": "wide",
  "/connect": "wide",
  "/security/devices": "narrow",
};
