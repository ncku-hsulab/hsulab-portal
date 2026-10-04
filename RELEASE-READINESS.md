# Release readiness

Use the project [TODO](TODO.md) as the current implementation and acceptance checklist. Product scope is defined by the two repositories' `REQUIREMENTS.md`. A working deployment does not imply complete product or security acceptance.

## Current production baseline

- Verified on 2026-10-05: website v0.1.7, [release run 37236171327](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37236171327), including clipped menu motion, stable homepage scrollbar space, shared public footers with `contact@hsulab.net`, and downloadable brand artwork and animation.
- Portal v0.1.6: [release run 37233817743](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37233817743), including session-scoped query caching, existing-session SSO continuation, mailbox motion fixes and explicit Worker redirect rejection.
- Both releases completed their hosted deployment jobs, NAS backup acknowledgement, Prisma migrations, readiness and public health checks.
- Primary PostgreSQL and private S3 data reside on the dedicated PVE Kubernetes data disk; migration restores matched public-table counts.
- Initial daily backup was retrieved, decrypted and checked against both database dump checksums.
- GitHub and Discord production runtime credentials were configured on 2026-10-05. Both providers are enabled; provider linking is completed by account owners.
- Daily encrypted backup `20261004T213102Z-daily` was acknowledged by NAS before the website v0.1.7 migration. The operator recovery key is stored outside archive retention with root-only access; see [recovery key custody](deploy/k8s/RECOVERY-KEYS.md).
- The receiver preloads immutable images before maintenance, then backs up, migrates and updates the application. Both application deployments are ready at 1/1 and Tunnel connectors at 2/2. Public health checks returned HTTP 200.
- Published MP4, PNG and SVG downloads matched the committed release assets. The dark animation remained visible while paused at 0.35 seconds after switching backgrounds; owner identity transactions and physical-device acceptance remain separate items in the TODO.

| Component        | Verified running image digest                                             |
| ---------------- | ------------------------------------------------------------------------- |
| Website          | `sha256:cb81441d20f56ca73140e705d8a571a6c1e8615ae3e3ea30b9fabafbd7ca71c8` |
| Portal API       | `sha256:aa143641bcd4fba8d1975f08474e464f92a0ea404f64ab94e243b2810299e156` |
| Portal dashboard | `sha256:9fc92d9d1e3940b3a798d74065c5f995d89787a407889d757415d31f5fa3545e` |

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
