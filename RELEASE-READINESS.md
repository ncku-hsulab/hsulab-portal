# Release readiness

Use the project [TODO](TODO.md) as the current implementation and acceptance checklist. Product scope is defined by the two repositories' `REQUIREMENTS.md`. A working deployment does not imply complete product or security acceptance.

## Current production baseline

- Website v0.1.4: [release run 37200768288](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37200768288).
- Portal v0.1.3: [release run 37200999562](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37200999562), including outgoing/inbound Worker publication.
- Both releases completed their hosted deployment jobs, NAS backup acknowledgement, Prisma migrations, readiness and public health checks.
- Primary PostgreSQL and private S3 data reside on the dedicated PVE Kubernetes data disk; migration restores matched public-table counts.
- Initial daily backup was retrieved, decrypted and checked against both database dump checksums.
- GitHub and Discord production runtime credentials were configured on 2026-10-05. Both providers are enabled; provider linking is completed by account owners.
- Daily encrypted backup `20261004T184213Z-daily` was acknowledged by NAS after OAuth configuration.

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
