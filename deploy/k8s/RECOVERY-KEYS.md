# Production backup recovery key

## Custody and access

The recovery private key is stored on NAS `10.70.0.46`:

```text
/volume1/hsulab-backups/hsulab-production-recovery-keys-DO-NOT-DELETE/
├── backup-decrypt.key
├── backup-public.pem
└── README.md
```

The directory is owned by root with mode `700`; files use mode `600`. Access requires an authorized NAS administrator through the established SSH and sudo path. This key decrypts backup archives; it is separate from the SSH transfer key. Do not paste key material into tickets, chat or Git.

The key directory is a sibling of `hsulab-production-DO-NOT-DELETE/{hourly,daily}` and is excluded from their automatic retention cleanup. It is not included in the application backup archives. Keep an independent offline copy: the NAS archive and NAS recovery key share the same failure domain. Independent offline custody remains tracked in the project's TODO.

## Verify the key

The active key's SHA-256 fingerprint of its DER-encoded SubjectPublicKeyInfo is:

```text
0cf6fde5c5691192ff471f3f02533567590b2499cf4a52439800a96a6f8f3520
```

Check on NAS without displaying the private key:

```sh
sudo openssl pkey \
  -in /volume1/hsulab-backups/hsulab-production-recovery-keys-DO-NOT-DELETE/backup-decrypt.key \
  -passin pass: -pubout -outform DER | openssl dgst -sha256
```

The result must match the fingerprint above and the certificate at `/opt/hsulab/config/backup-public.pem` on the Kubernetes host. The NAS key was verified against the active certificate and used to decrypt a synthetic AES-GCM archive with OpenSSL 4.0.3. This verifies key compatibility, not a complete production-data recovery exercise.

## Decryption and handover

Use **OpenSSL 3 or later** on a trusted recovery host. Synology's built-in OpenSSL 1.1 cannot decrypt the CMS authenticated-enveloped AES-256-GCM format used by these backups. Do not change the encryption format just to use that older binary.

An authorized administrator should transfer the selected archive and key over the existing authenticated SSH path into a private recovery directory. Use directory mode `700` and `umask 077`; avoid shared folders and terminal output of key material. Confirm file permissions and the public-key fingerprint before decrypting.

```sh
umask 077
openssl version # Must be OpenSSL 3 or later.
openssl cms -decrypt -binary -inform DER -in BACKUP.cms \
  -inkey backup-decrypt.key -out restored.tar.gz
mkdir -m 700 restore-review
tar -xzf restored.tar.gz -C restore-review
(cd restore-review && sha256sum -c SHA256SUMS)
```

The decrypted archive contains credentials and private application data. Restrict its access throughout recovery. Inspect and restore to isolated empty databases and object stores before switching traffic; do not overwrite serving storage. Follow the repository's Kubernetes recovery runbook for the remaining steps.

During handover, confirm administrative access, key fingerprint, decoder compatibility and independent offline custody. Preserve private keys needed by retained archives when rotating encryption keys. Do not remove this key while any retained archive still requires it.
