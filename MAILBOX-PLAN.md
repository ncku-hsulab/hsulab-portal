# Portal mailbox

The mailbox is part of Portal. Cloudflare Email Workers provide real-time delivery and API access; PostgreSQL and private S3 on Kubernetes own storage. NAS stores encrypted recovery copies. There is no mailbox synchronization, polling importer, D1 or R2 store.

```text
Cloudflare catch-all -> hsulab-inbound-mail -> authenticated storage API -> Portal DB/private S3
Portal /mailbox -> same-origin session BFF -> Worker API -> the same storage API
```

The configured Gmail forwarding copy is retained.

## Development channel

The same inbound Worker implementation supports `/development/mail/...` with independent development signing keys, storage token and storage origin. The local Portal API selects this channel with `MAILBOX_WORKER_CHANNEL=development`. The Worker verifies the canonical `/mail/...` path with the selected key; each storage API revalidates the assertion and its own live session and ACLs. Credentials cannot cross channels. Missing development configuration or overlapping credentials/storage origins reject requests without falling back to production.

Cloud development requires a separate protected HTTPS storage origin exposing only the authenticated internal mailbox API. The existing production Worker's update remains unpublished until explicitly approved. Local development currently runs the same implementation with Wrangler on loopback, alongside its own PostgreSQL and private S3. Email delivery and scheduled cleanup continue to use production storage only. See [local development](docs/LOCAL-DEVELOPMENT.md).

## Authentication and authorization

The BFF validates the current session and signs a 60-second ES256 request containing actor/session UUIDs, method, full path/query, body SHA-256, issuer and audience. The private signing key remains on the backend.

The Worker verifies that request and uses an independent storage token. The storage API revalidates the signature, live session, active account and object ACL. Arbitrary user IDs, Cloudflare IPs, matching emails and a global administrator role do not grant access to personal mailboxes.

Personal addresses have explicit owner UUIDs; owners read and manage their mailbox, and no role (including administrator) reaches them. Shared and quarantine mailboxes have explicit per-person read/manage grants and, since 2026-10-07 (approved by the user), role grants: everyone currently holding a granted role may read or manage it, and losing the role removes access on the next request. Each shared mailbox needs at least one manager (person or role). Only managers may trash, restore or permanently delete shared messages. Shared deletion affects all members.

Unknown envelope recipients go to a designated administrator quarantine mailbox, excluded from the combined normal-mailbox view. The first personal/shared addresses and owners must be assigned explicitly.

Writes enforce same-origin/CSRF protection, absolute state and version CAS; conflicts return 409. GET does not mark messages read or delete them. Limits include 120 requests per actor/minute at the Worker, 16 KiB JSON, 100-character search and stable cursors with up to 50 messages per page.

## Storage and MIME

- Raw MIME is limited to 25 MiB. Create an object manifest before private S3 writes and publish the message only after successful persistence.
- PostgreSQL advisory transaction locking serializes capacity reservations. The default mailbox storage limit is 10 GiB; raw MIME and attachments reserve a conservative two times the input size.
- Capacity failure retains the Gmail fallback; do not claim a backend copy exists.
- postal-mime 4.0.2 parses with MIME depth 20, 64 KiB headers, at most 100 attachments and bounded body projection.
- HTML is projected to text. The reader does not render remote images, scripts or untrusted HTML. Original MIME is downloadable through authorization.
- Parser or attachment-write failure retains the complete raw message as `raw_only`. Incomplete attachments are unavailable, with the exact delivery manifest retained for cleanup.
- `hsulab-protal-mail-do-not-delete` is a private bucket separate from application icons. It has no public permission or host port.
- Every download rechecks authorization and streams through the BFF with attachment, octet-stream, nosniff, sandbox and no-store semantics; clients receive no S3 credentials, keys or public URLs.

The Worker attempts the configured Gmail forwarding path and backend persistence independently. If only Gmail succeeds, record that backend storage failed. If both fail, fail the handler; do not assume automatic Cloudflare redelivery or prematurely acknowledge delivery through a background task.

## Trash and permanent deletion

Trash expiry is `trashedAt + 30 days` in UTC. Repeating the same delete does not extend retention. Restore preserves personal read/starred/archived state.

Trash, normal folders, search and unread counts remain distinct. Expired messages or messages with an acquired purge lease cannot be restored or downloaded. Permanent deletion applies only to messages already in Trash; the UI confirms the mailbox and destructive action.

Manual deletion and the Worker cron at minute 17 each hour use the same storage operation: batches of at most 10 messages, a five-minute lease and awaited deletion of exact object keys. Only then remove body, attachment metadata, personal state and addresses. Interrupted cleanup returns 202 pending and retains the manifest for a later bounded retry.

Keep minimal delivery ID, mailbox ID, deletion time and audit data to prevent retries from reviving deleted mail. Retention expiry closes access immediately; physical cleanup may lag because of failure or backlog.

Deleting production mailbox data does not remove Gmail copies or existing backups. Review deletion audit records before restoring old archives.

## Mailbox administration

Inside the deployed Portal API container, use its existing runtime environment and substitute approved addresses, owners and grants:

```sh
bun run mailbox:configure quarantine 'Quarantine' - ADMIN_USERNAME:manage
bun run mailbox:configure personal 'Mailbox name' ADDRESS@hsulab.net OWNER_USERNAME
bun run mailbox:configure shared 'Mailbox name' ADDRESS@hsulab.net MANAGER:manage READER:read
```

The host command checks that accounts exist and are not disabled, updates explicit ACLs atomically and records an audit. It does not reassign an existing personal mailbox to another owner. The administrator API `POST /api/v1/mail/mailboxes` also validates central roles and member IDs.

Administrators normally use Portal's 信箱管理 page (`/admin/mailboxes`, admin API `GET/POST /api/v1/admin/mailboxes`, `PATCH /api/v1/admin/mailboxes/{id}`): create personal or shared addresses, grant shared mailboxes to roles and people, rename, and disable. Edits carry the mailbox revision (stale edits return 409) and write an audit event. A disabled mailbox stops matching its address, so new mail lands in quarantine; stored mail is kept and hidden until it is enabled again. The quarantine mailbox cannot be disabled. These endpoints only edit Portal's mailbox records, so they do not go through the mail Worker.

## Acceptance

CI's `mailbox-flow.integration.ts` uses isolated database/S3 services and synthetic accounts to check ACL, MIME, downloads, CAS, CSRF, retention and interrupted cleanup. Deployment acceptance additionally requires one real catch-all delivery, its original MIME/attachments and an authenticated owner session.

Normal Portal builds load real API data. Synthetic `mailbox-preview.html` is development-only and excluded from the production build. See [deployment](DEPLOYMENT.md) and [TODO](TODO.md).
