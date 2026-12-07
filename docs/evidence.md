# Photo evidence

Attendance decodes JPEG and PNG uploads, applies orientation, and saves a sanitized JPEG without EXIF metadata. A local [UltraFace model](../apps/attendance-service/models/README.md) checks for at least one face. Both camera and manual uploads go through the same checks. A face score and the declared source cannot establish that the photo was taken live, who is in it, or where it was taken. Manual evidence can receive a separate HR decision.

## Encryption and storage

Attendance uses native ML-KEM-768 to establish a fresh shared secret per object. HKDF-SHA-384 derives the AES-256-GCM key from that secret. The versioned envelope carries the KEM ciphertext, salt, nonce, and authenticated context. The encrypted JPEG is stored on a private local filesystem and MySQL holds the object reference and metadata. The post-quantum protection covers photo storage. Transport has separate TLS controls.

An object lease covers publication and the database transaction. Attendance publishes the encrypted file before committing its reference. If the commit outcome is uncertain, it checks for a committed reference before removing the file. Maintenance reconciles old unreferenced files under the same lease. The storage directory requires a filesystem with hard links and fsync, mode 0700, and a location outside the public web tree.

HR can retrieve an unexpired photo through the gateway. Attendance authenticates the envelope, checks its database association, and commits an access audit before returning image bytes. An unavailable object, failed authentication, or failed audit prevents delivery.

See the [envelope implementation](../apps/attendance-service/src/evidence/crypto.ts) for the binary format. The [local setup](local-demo.md#2-start-mysql-and-set-up-keys) covers initial key generation. To rotate keys, generate a new ID in the same directory, set `EVIDENCE_ACTIVE_KEY_ID`, and restart Attendance. Keep older manifest entries and private keys while their objects or backups are retained. Old photos still use the key they were encrypted with.

## Retention

| Data | Retention |
| --- | --- |
| Encrypted photo bytes | 30 UTC days from the punch, with access blocked at expiry even if the file is still on disk. |
| Attendance metadata, including location and reviews | Eligible after 12 calendar months from the saved local work date. Deletion waits for all linked photos and receipts to clear. |
| Request receipts | 24 hours from insertion. Replay leaves the expiry unchanged. |

The full Compose stack provisions the maintenance login during setup. See the [container retention command](deployment.md#operations-and-recovery). For native development, provision the separate maintenance login with a 48-character hex `ATTENDANCE_MAINTENANCE_PASSWORD`. Use `--apply` only after reviewing the dry-run output. The maintenance process needs access to the same private storage directory.

```bash
bash infrastructure/mysql/provision-attendance-maintenance.sh
npm run evidence:maintain -w apps/attendance-service -- --batch=100
npm run evidence:maintain -w apps/attendance-service -- --apply --batch=100
```

The [disposable integration run](../README.md#run-the-checks) exercises encryption, backpressure, review, and retention. To time individual image, encryption, and storage stages, run `npm run evidence:benchmark -w apps/attendance-service` after building. See the [recorded local benchmark](phase6-measurements.json) for the test environment and sample sizes.
