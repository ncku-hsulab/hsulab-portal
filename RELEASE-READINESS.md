# Release readiness

Use the project [TODO](TODO.md) as the current implementation and acceptance checklist. Product scope is defined by the two repositories' `REQUIREMENTS.md`. A working deployment does not imply complete product or security acceptance.

## Current production baseline

- Verified on 2026-10-06: website v0.1.8, [release run 37361024583](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37361024583). This Portal update did not change the website repository or its running image.
- Portal v0.1.9: [release run 37381227764](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37381227764), with successful exact-commit [CI 37380731490](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37380731490). It implements read-only provider inventory, bounded route diagnostics, guarded recovery from outdated lazy-loaded assets, and `no-store` asset error responses.
- The Portal deployment's initial Tunnel restoration response timed out after the provider had applied the route. The operator verified the live route, installed bounded route retries with a retained script checkpoint, and reran only the failed deployment job. Attempt 2 completed successfully, reusing the already-completed migration. Both releases have successful hosted deployment, backup acknowledgement, readiness and public health evidence.
- Primary PostgreSQL and private S3 data reside on the dedicated PVE Kubernetes data disk; migration restores matched public-table counts.
- Initial daily backup was retrieved, decrypted and checked against both database dump checksums.
- GitHub and Discord production runtime credentials were configured on 2026-10-05. Both providers are enabled; provider linking is completed by account owners.
- Daily encrypted backup `20261005T222937Z.cms` was acknowledged by NAS during Portal release recovery and verified present with root-only file permissions. This is transfer evidence, not a new restore exercise. The operator recovery key is stored outside archive retention with root-only access; see [recovery key custody](deploy/k8s/RECOVERY-KEYS.md).
- The receiver preloads immutable images before maintenance, then backs up, migrates and updates the application. Both application deployments are ready at 1/1 and Tunnel connectors at 2/2. Public health checks returned HTTP 200.
- Previous website acceptance verified MP4, PNG and SVG downloads against committed assets, and a paused dark animation at 0.35 seconds after switching backgrounds. Owner identity transactions and physical-device acceptance remain separate items in the TODO.
- The authenticated Portal account/security pages and new sync center loaded in Chrome. The affected physical iPhone browser error has not been reproduced or accepted as resolved; bounded diagnostics are available to identify it. A missing production asset returned HTTP 404 with `Cache-Control: no-store`.
- Live provider inventory remains disabled pending approval and installation of dedicated GitHub App/Cloudflare read-only credentials and an automatic refresh cadence. No live roster or Cloudflare snapshot has been collected. Inventory does not create accounts, bind identities or grant roles; see [provider inventory](docs/PROVIDER-INVENTORY.md).

| Component        | Verified running image digest                                             |
| ---------------- | ------------------------------------------------------------------------- |
| Website          | `sha256:817bd80febabb6dd353a28d98da813d8c459a15214ad1477849a6492ce4a1523` |
| Portal API / inventory | `sha256:5182307366e0cc90989df7ca4fd0e9d65784cce1280eef4248f8c0e342204cbb` |
| Portal dashboard | `sha256:c36f61f44435ef7289af3f2649ab8bfd51d7d1d9336476091efbda9e03d54f5e` |

Current image and migration state must be read from the running namespace and deployment state. Version labels and historic CI checks are not runtime health evidence.

## Required evidence

| Area          | Acceptance evidence                                                              |
| ------------- | -------------------------------------------------------------------------------- |
| Release       | Exact-commit successful CI, immutable images and completed deployment            |
| Persistence   | Independent database/object storage, retained volumes and recovery configuration |
| Backups       | Successful transfer, recent completed archive and isolated restore verification  |
| Identity      | Real owner email/Passkey/provider transactions, MFA and revocation behavior      |
| Mailbox       | Real routed MIME/attachments, explicit ACL and retention behavior                |
| Mail          | Recipient receipt and authentication headers, not only provider acceptance       |
| Authorization | Negative object/field/role tests and protected-cache isolation                   |
| Operations    | Monitored health/backup age, capacity alerts and recovery procedure              |

See [CI/CD](docs/CI-CD.md), [deployment](DEPLOYMENT.md), [Kubernetes](deploy/k8s/README.md) and [mailbox](MAILBOX-PLAN.md) for the procedures. Remaining gaps stay visible in [TODO](TODO.md).
