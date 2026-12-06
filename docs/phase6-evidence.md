# Phase 6: private photographic evidence

Attendance now accepts real photographic check-in/out evidence. The gateway still resolves the current Workforce session on every protected call and forwards only its verified identity over pinned, hostname-verified mTLS. Workforce owns accounts; Attendance owns image processing, encrypted objects, metadata, access auditing and retention. No React screens are included.

## Submission and authoritative time

```mermaid
sequenceDiagram
  participant Browser
  participant Gateway
  participant Workforce
  participant Attendance
  participant Worker as Bounded image worker
  participant Disk as Private filesystem
  participant DB as MySQL
  Browser->>Gateway: Octet-stream photo + source + request key
  Gateway->>Workforce: Resolve current session and role
  Gateway->>Attendance: Verified identity over pinned mTLS
  Attendance->>DB: Employee named lock, original-byte fingerprint, replay/eligibility
  Attendance->>Worker: Strict decode, orient, sanitize, local face inference
  Worker-->>Attendance: Sanitized JPEG and original decoded metadata
  Attendance->>DB: Object named lease (same connection)
  Attendance->>Disk: Encrypt, fsync staging, atomically publish envelope
  Attendance->>DB: Begin transaction, recheck eligibility/replay
  Attendance->>DB: Insert event with MySQL time, photo metadata, receipt
  Attendance->>DB: Recheck official instant, commit
  Attendance->>DB: Verify committed object association, release leases
  Attendance-->>Browser: Original attendance receipt
```

Transport remains `application/octet-stream`, exactly one binary photograph, maximum **5 MiB**. Original bytes are SHA-256 hashed on the server and remain part of the existing version-1 canonical fingerprint. Sanitization, random storage identifiers and random encryption never change that fingerprint. Existing receipts resolve before inference or encryption. A committed retry does not create another object or extend the original 24-hour receipt expiry.

An employee named lock serializes assignment/punch changes, including concurrent identical uploads; it is not an InnoDB row lock. Image processing runs **before** the SQL transaction, while that named lock remains held. The transaction re-resolves the occurrence and checks the originally selected local work date and the actual inserted event instant. MySQL still assigns `submitted_at` after preparation. Processing and storage latency therefore contribute to lateness and may cause a request to cross shift end or midnight and be rejected. Upload start time, browser time, EXIF, filenames and source labels do not assign official attendance time. Checkout pairing and the exact microsecond/overnight calculations are unchanged.

Camera and manual declarations both require valid decoded images and detectable faces. CAMERA has no fabricated approval; MANUAL remains PENDING until the existing immutable HR decision. Rejected/pending check-in evidence does not prevent checkout. A source field is a workflow declaration: an untrusted client can label an existing image CAMERA. This phase does not authenticate live-camera provenance.

## Validation and resource limits

`sharp@0.35.6` handles JPEG and PNG bytes, independent of transport MIME labels. It uses strict decoder warnings, a 20,000,000-pixel input bound and an 8,192-pixel maximum on either input dimension. Multiple pages, GIF/WebP/SVG and animated PNG control chunks are rejected. Truncated/invalid inputs and malformed metadata fail closed. Orientation is applied before further processing. The accepted image is flattened against white, converted to sRGB and encoded as quality-90 JPEG without EXIF/GPS/camera/ICC metadata. Dimensions are preserved apart from EXIF rotation; this is not a low-resolution thumbnail.

The database's `media_type`, `byte_size`, `width_px`, `height_px` retain their **decoded input** meaning, including dimensions before orientation. The envelope separately authenticates normalized JPEG dimensions, size and media type. No migration is needed. Original bytes are never written to storage. The encrypted file and returned HR image are the sanitized JPEG.

| Configuration | Default / permitted bound |
|---|---|
| `EVIDENCE_WORKERS` | 2 reusable child processes; 1–2 allowed |
| `EVIDENCE_MAX_DIMENSION` | 8192; 320–8192 |
| `EVIDENCE_MAX_PIXELS` | 20000000; 76800–20000000 |
| `EVIDENCE_MAX_OUTPUT_BYTES` | 5242880; 1024–5242880 |
| `EVIDENCE_PROCESS_TIMEOUT_MS` | 8000; 1000–8000 |
| `EVIDENCE_FACE_THRESHOLD` | 0.9; 0.5–1 |

Workers initialize predictably at service startup, check the bundled model digest and reuse one CPU model per worker. There is no inference request queue: saturated workers return `503 EVIDENCE_BUSY`. A wall timeout kills the child process, including stuck native inference, and attempts a fresh worker. Failed replacement leaves reduced capacity, never a validation bypass. Each worker uses one libvips/ONNX execution thread and a 192 MiB V8 heap limit. This is **not** an operating-system limit on native memory. Pixel/process/concurrency bounds limit native allocations; enforce process/container memory limits in deployment. Sharp's native timeout supplements the child deadline. Initialization has a 20-second limit.

Before raw-body parsing, each executable listener limits uploads to 12 active requests and 30 seconds, checks oversized Content-Length, and relies on the 5 MiB parser limit for chunked bodies. Compressed binary bodies are refused. The gateway additionally allows 60 photo attempts per authenticated actor per minute per instance, with a bounded identity map. There is no cluster-wide limiter. Nest’s first-party throttler was inspected; guard-level throttling alone cannot bound pre-parser buffers, so this phase uses a small admission middleware plus the actor counter at the existing verified-identity routing point. Current-session authorization precedes expensive processing. Production edge limits and storage monitoring remain necessary.

UltraFace RFB-320 executes locally with `onnxruntime-node@1.31.1`, using RGB 320×240 channel-first `(value-127)/128` input and a face score threshold. At least one qualifying detection suffices; multiple faces are allowed. See [pinned model, hash, upstream and MIT license](../apps/attendance-service/models/README.md) and [public-domain NASA test-photo provenance](../apps/attendance-service/test/fixtures/README.md). No external inference calls, embeddings, demographic analysis, enrollment, coordinates or biometric templates are stored.

Presence detection is not recognition, identity, liveness, location, freshness, continuous work or deepfake detection. Printed, historical and generated faces can pass. Pose, lighting and occlusion can reject legitimate users. Production thresholds need representative consented evaluation.

## Application-layer post-quantum encryption

Node 26.14.0 / OpenSSL 3.5.9 provide actual native `generateKeyPairSync('ml-kem-768')`, `encapsulate` and `decapsulate`; API availability and behavior were executed locally. This uses standardized ML-KEM-768, not a renamed pre-standard Kyber implementation. [Node crypto API](https://nodejs.org/api/crypto.html) · [NIST FIPS 203](https://csrc.nist.gov/pubs/fips/203/final).

```mermaid
flowchart LR
  Pub[Active ML-KEM-768 public key] --> KEM[Fresh encapsulation]
  KEM --> Shared[32-byte shared secret]
  KEM --> KC[1088-byte KEM ciphertext]
  Shared --> HKDF[HKDF-SHA-384]
  Salt[Random 32-byte salt] --> HKDF
  Context[Domain + version + object ID + key ID] --> HKDF
  HKDF --> AES[AES-256-GCM]
  Photo[Sanitized JPEG] --> AES
  Nonce[Random 12-byte nonce] --> AES
  AAD[Versioned header and context as AAD] --> AES
  AES --> Object[Ciphertext + 16-byte tag]
  KC --> Object
```

ML-KEM establishes a shared secret; AES encrypts the image. Fresh encapsulation, salt and nonce are generated for every object with Node's cryptographic randomness. No plaintext or weaker-mode fallback exists. KEM operations are native and brief; the larger image workload is isolated in child processes. Temporary secret buffers are cleared where accessible. JavaScript strings, IPC copies, native allocations and garbage-collected memory cannot be guaranteed zeroized.

This protects encrypted stored photographs from an adversary without private keys. It does not establish PQ transport, end-to-end encryption, a combined classical/PQ KEM, signatures or formal FIPS module validation. An attacker controlling the running Attendance process and its keys can decrypt accessible objects; endpoint and key protection remain essential. Database metadata and envelope headers are not confidential.

### Version 1 persisted envelope

Binary encoding is `8-byte ASCII WFHEV001 | uint32-BE header byte length | UTF-8 JSON array | JPEG ciphertext | 16-byte GCM tag`. Header length is 100–4096 bytes; total object length is at most 6 MiB; plaintext is at most 5 MiB. The JSON must round-trip exactly through `JSON.stringify`, eliminating alternate whitespace/encodings. The array has exactly these 20 ordered fields:

| Index | Meaning |
|---|---|
| 0–4 | `WFH-EVIDENCE`, integer `1`, `ML-KEM-768`, `HKDF-SHA-384`, `AES-256-GCM` |
| 5–8 | 32 lowercase hex object ID, recipient key ID, CAMERA/MANUAL source, original upload SHA-256 hex |
| 9–12 | Decoded input media type, original byte size, input width, input height |
| 13–16 | `image/jpeg`, sanitized byte size, sanitized width, sanitized height |
| 17–19 | Canonical base64: 1088-byte KEM ciphertext, 32-byte salt, 12-byte nonce |

AAD is the complete 12-byte prefix plus header. HKDF info is the UTF-8 serialization of `['WFH-EVIDENCE-KEY',1,objectId,keyId]`, with SHA-384, the KEM secret, stored salt and 32-byte output. Lengths, version and algorithm tuple are checked before decapsulation. The database object ID, source, key ID, envelope version and original image metadata must match the authenticated header. Random object ID binding prevents cross-object substitution without requiring a future event ID. GCM authentication must succeed before any plaintext leaves Attendance; implicit rejection by ML-KEM never counts as successful decryption.

Neither keys, raw shared secrets nor AES keys occur in the envelope or MySQL. The header's original digest is informational authenticated context; logical retry comparison remains the persisted Phase 5 request fingerprint. Retain this format specification with backups.

## Keys and rotation

Generate keys explicitly, never during normal startup:

```bash
npm run evidence:keygen -w apps/attendance-service -- "$PWD/secrets/evidence-keys" evidence-2026-01
```

The command creates a new SPKI public PEM, PKCS#8 private PEM and a `keys.json` map of `keyId: [publicBasename, privateBasename]`; files use 0600 and the directory 0700. Existing IDs/files are never overwritten. Run this administrative command serially; concurrent invocations fail on exclusive manifest staging. Configure absolute `EVIDENCE_KEY_MANIFEST` and `EVIDENCE_ACTIVE_KEY_ID`. Startup validates private file modes, algorithm type, configured active ID and an actual encapsulation/decapsulation pair check for every retained entry. Missing/invalid keys stop startup. Use a dedicated service OS identity and read-only secret mounts; never give Gateway or the frontend these files.

For forward rotation, generate a fresh ID in the same directory, leave older manifest entries/files, change the active ID and restart Attendance. New objects use the new public key; old objects select their original retained private key. Restart is required to reload keys. Back up the manifest and retained private keys in an access-controlled, separately protected offline backup, and test restoration. Back up database/object state consistently. Losing a private key irreversibly loses its retained photographs. Exposure compromises objects encrypted for that key; forward rotation does not repair old ciphertext. This implementation does not re-encrypt old photos. Retire a key only after all corresponding retained objects and relevant backups have expired or been handled according to an explicit backup policy. Do not silently delete old keys.

## Storage, transactions and recovery

`PrivateStorage` has only private put/read/delete plus bounded maintenance enumeration. Use an absolute persistent `EVIDENCE_STORAGE_DIR`, owned by the Attendance OS identity at mode 0700, outside any public/static tree. Object paths use only a server-generated random 16-byte key, hex encoded under its two-character shard. Files use 0600. There are no public URLs, original filenames or user-supplied paths. Root/symlink ancestry and shard types/modes are validated; object opens use `O_NOFOLLOW`. Keep the directory and its parent protected from untrusted OS users. A malicious local actor with the service's filesystem authority is outside the boundary.

Staging uses an exclusive `.part` file, file fsync, atomic non-overwriting hard-link publication to `.evidence`, directory fsync, unlink and another directory fsync. Newly created shard directories are synced in the root. This requires a local persistent filesystem supporting hard links and fsync; network/object-storage semantics are not presumed. There is a 64 MiB free-space reserve in addition to the incoming object; ENOSPC/write failures fail the submission. Quotas and disk alerts still belong in operations. No plaintext temporary files are created.

```mermaid
flowchart TD
  Prepared[Validate and encrypt] --> Lease[Acquire object named lease]
  Lease --> Publish[Durable private publication]
  Publish --> SQL[Attendance SQL transaction]
  SQL -->|Commit confirmed| Referenced[Metadata references object]
  SQL -->|Rollback or uncertain ACK| Verify[Fresh autocommit association check]
  Verify -->|Referenced| Keep[Keep object]
  Verify -->|Unreferenced| Remove[Delete attempt object]
  Verify -->|Cannot determine| Defer[Leave encrypted object]
  Publish -->|Process interruption| Defer
  Defer --> Reconcile[Maintenance age grace + object lease + DB association]
  Reconcile -->|No reference and no active lease| Remove
  Reconcile -->|Reference or active lease| Keep
```

The lease is on the punch connection and remains until settlement. Expensive work holds no InnoDB row locks. A known rollback cleans its distinct unreferenced object. An ambiguous commit checks actual committed metadata; failed verification leaves the object intact for reconciliation. A process crash releases MySQL leases when its connection closes. Objects are fully published before the attendance transaction starts, so successful commits normally reference durable bytes. External volume loss, operator deletion and filesystem corruption remain operational failures; they never fabricate replacement photos.

Reconciliation accepts only objects at least one hour old, acquires their exact object lease non-blockingly and checks the unique DB object association before deleting. Age alone never authorizes deletion. `.part` objects from interrupted publication converge too. Reconciliation rotates a durable cursor over 256 shards, one shard per invocation, capped at `batch*100` directory candidates and `batch` abandoned deletions; at one invocation/minute a normal full sweep takes about 4 hours 16 minutes. Use an adequate batch for the per-shard retained population. Extremely oversized shards can need a larger batch; the current engineering limit is 1000, or 100,000 candidates/shard. The 300,000-photo assumption averages about 1,172/shard. A crash can repeat a shard or defer it to the next sweep. Referenced published objects are never garbage-collected. An old staging hard link can be removed only after its referenced published object is confirmed readable. Empty shard directories are harmless.

A future private object-store adapter can replace file publication/read/delete while keeping preparation, envelope, attendance and audit logic; it must preserve conditional publication and reconciliation semantics. No generic public-storage framework is introduced. Nest's first-party storage package was inspected; its URL-oriented API did not provide this exact fsync/lease publication contract.

## HR retrieval, review and audit

```mermaid
sequenceDiagram
  participant HR
  participant Gateway
  participant Attendance
  participant DB
  participant Disk
  HR->>Gateway: GET evidence event/photo with session cookie
  Gateway->>Gateway: Resolve Workforce role and enforce HR_ADMIN
  Gateway->>Attendance: Pinned mTLS + verified actor
  Attendance->>DB: Lock photo row, check lifecycle and DB expiry
  Attendance->>Disk: Bounded private envelope read
  Attendance->>Attendance: Validate association, decapsulate, authenticate GCM
  Attendance->>DB: Insert PHOTO_ACCESSED audit, recheck expiry, commit
  Attendance-->>HR: Sanitized JPEG with private/no-store and nosniff
```

`GET /api/hr/attendance/evidence/:eventId/photo` permits only current HR_ADMIN users. Employees retain history/metadata access but cannot retrieve photo content. Plaintext is released only after full authentication and the audit commit; audit failure returns no photo. Access denied after DB expiry even if deletion has not run. Missing bytes return `503 EVIDENCE_MISSING`, corrupt/undecryptable bytes `503 EVIDENCE_UNREADABLE`, and ended retention `410 EVIDENCE_EXPIRED`. Internal cryptographic errors and private identifiers are not returned. `GET .../:eventId/audit` returns the first 100 immutable audit entries in ID order, with MySQL timestamps. It is a bounded demonstration endpoint, not a bulk export.

Review locks the same photo row as retrieval/purge, checks technical/storage/expiry eligibility and authenticates the underlying object before a new decision. The timestamp check remains after decision insertion, so time spent verifying cannot make an expired decision valid. Existing receipt replays return the original final decision without re-reading bytes. Original punch times, ownership, snapshots, source and final decisions cannot be edited through these APIs. An HR rejection is distinct from technical validation failure. Access and review do not extend retention.

## Retention operations

```mermaid
stateDiagram-v2
  [*] --> Preparing
  Preparing --> Published: validated encrypted object
  Published --> Stored: event + metadata + receipt commit
  Published --> Abandoned: rollback or crash
  Abandoned --> Deleted: lease-safe reconciliation
  Stored --> Expired: event timestamp + 30 UTC days
  Expired --> Purged: delete confirmed or already absent
  Purged --> MetadataEligible: saved work date + 12 calendar months at local midnight
  MetadataEligible --> MetadataDeleted: all photos purged and receipts retired
```

Thirty days is exact UTC calendar-day arithmetic from MySQL event time, including six fractional digits. Metadata eligibility uses MySQL `DATE_ADD(work_date, INTERVAL 12 MONTH)` and saved Indonesian timezone (fixed UTC+7/+8/+9); no OS clock change or timezone-table import is required. Leap-day clamping is preserved. Incomplete sessions are eligible too. Exceptionally late checkout may produce new bytes and a receipt for an already metadata-eligible session: parent metadata stays until every photo is PURGED and every dependent receipt has been retired. Eligibility is not an unconditional deletion date.

Use a separate `attendance_maintenance` login with `attendance_retention` role; provision as an operator:

```bash
bash infrastructure/mysql/provision-attendance-maintenance.sh
npm run evidence:maintain -w apps/attendance-service -- --batch=100
npm run evidence:maintain -w apps/attendance-service -- --apply --batch=100
```

Set its separate 48-hex password in `ATTENDANCE_MAINTENANCE_PASSWORD`. The SQL role has only SELECT/DELETE on dependent attendance tables and UPDATE(storage_state) on photo metadata. It cannot change original facts, create events, read Workforce or change policies/assignments. The normal runtime keeps its original append-only grants and no DELETE privilege. No forward schema migration or writer-grant expansion was needed.

The default is a dry run; only `--apply` deletes. Results report expired photos/receipts, eligible sessions, abandoned objects, unexpected missing objects and failures. A single MySQL named maintenance lock prevents conflicting instances. Each photo is row-locked through physical deletion and state commit, serializing retrieval/review. Deletion failure leaves STORED. Deletion followed by a failed DB update leaves inaccessible expired evidence; retry observes missing bytes, reports that inconsistency and converges to PURGED. Repeated runs are safe. Receipts are deleted only after expiry, in bounded batches. Metadata deletes audit, review, photo, event, session in FK order; it never deletes policies, employees or assignments. The employee lock excludes concurrent late checkout during metadata deletion.

Schedule this explicitly in a trusted operator's cron/systemd environment after reviewing dry-run output, for example once per minute with `--apply --batch=100`. Supply the same persistent storage directory and the maintenance credential via protected configuration, not command-line password arguments. SIGINT/SIGTERM stop between bounded items; an in-flight atomic item completes. SQL failures fail the operation or increment the photo failure count; inspect output and rerun after correction. No destructive retention demonstration should run on development/user data: `npm run test:phase6` supplies disposable fixtures.

## Threat model and remaining deployment work

The implementation addresses untrusted image bytes, decoded-pixel bombs, bounded processing concurrency, unauthorized HR photo access, object substitution/tampering, private filesystem traversal, independently randomized encryption, audit-before-release, retry integrity and crash-safe object/SQL coordination. Supply chain is pinned with npm integrity records, a committed model hash and model license. Production npm audit results and actual verification are in the verification guide.

It does not defend against compromised Attendance code/private keys, authorized HR misuse, privileged OS access, malicious storage administrators, all decoder/native-runtime vulnerabilities, traffic analysis or backups retaining evidence beyond online retention. Photo deletion is filesystem unlink, not guaranteed secure erasure on SSDs/snapshots/backups. The service sees plaintext in memory. Enforce encrypted host volumes/backups, restricted service identities, backup retention, monitoring, edge HTTPS, resource quotas and deployment controls. Database TLS still has the documented **local hostname-verification exception**; gateway-to-Attendance mTLS verifies hostname and pinned client identity. Full containerization, production database hostname checks, deployment-scale capacity and browser E2E remain Phase 8. React camera/HR interfaces remain Phase 7.
