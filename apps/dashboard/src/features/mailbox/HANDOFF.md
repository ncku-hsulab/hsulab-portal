# Mailbox frontend integration

The production `/mailbox` route uses the authenticated same-origin BFF, Email Worker and Kubernetes PostgreSQL/private S3. NAS retains encrypted backups. Explicit owner/shared-manager permissions, Gmail copies and 30-day Trash are part of the API contract.

The generated OpenAPI contract defines response types. Boundary parsers validate responses; `mailbox-live-page.tsx` owns server queries, search, cursors and absolute-state writes. Successful writes update the UI; CAS conflicts request a refresh instead of silently retrying.

`sample-data.ts` and `mailbox-preview.html` are development-only design fixtures. Production builds contain only the real entry point and never create a demonstration session. The frontend does not decide ACLs, receive service/S3 credentials or render message HTML. Downloads use authorized same-origin streaming.

Preserve focus return, mobile navigation/scroll restoration, keyboard interaction and reduced-motion behavior. Real catch-all/attachment acceptance and the first explicit mailbox assignments remain in the root [TODO](../../../../../TODO.md). Access, capacity and retention rules are in [MAILBOX-PLAN.md](../../../../../MAILBOX-PLAN.md).

The list shares SwipeRow with notifications. Archive or restore affects only the swiped message and preserves its read state. Trash has no swipe action. The reader exposes full addresses and copy actions in the address popover. Escape closes that popover before leaving the mobile reader.
