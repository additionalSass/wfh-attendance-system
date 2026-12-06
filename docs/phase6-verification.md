# Run and verify Phase 6

The backend can be demonstrated with an API client or curl before Phase 7's React screens exist. No validation/decryption bypass or test-photo API is exposed.

## Easiest safe demonstration

With Node 26.14.0, npm, Bash, OpenSSL and Docker running, from the repository root:

```bash
npm ci
npm run build
npm test --workspaces --if-present
npm run test:phase6 -w apps/attendance-service
npm run evidence:benchmark -w apps/attendance-service
```

The Phase 6 runner creates and removes only its own disposable MySQL 8.4 container, temporary CA/certificates, PQ keys and evidence directory. It verifies the server UUID/database/account and TLS, migrates up/down/up, checks zero schema differences and restricted grants, then starts all compiled backend services. It runs the existing schema, Workforce and Phase 5 suites before the real-photo workflow and benchmark. It never resets the configured development databases, removes user volumes, changes the host clock or installs a public test provider. MySQL connection clocks are controlled only in isolated historical fixtures. Synthetic Phase 5 providers remain test-only; their old unavailable-provider test now expects `400 INVALID_PHOTO` for its invalid bytes on the normal provider.

The real workflow logs in an employee and HR admin through Workforce, submits the public-domain NASA face image, replays, checks out, reads history, retrieves audited HR images and reviews manual evidence. Negative cases include no-face/invalid/oversized uploads, employee photo access, missing/tampered objects, failed auditing/crypto/receipts, concurrent keys and lost commit acknowledgment. Retention tests use disposable expired fixtures and injected failure boundaries, including retry after unlink, expiry denial, local calendar arithmetic, purge/review serialization and late-checkout dependencies. They do not use employee photos.

`PHASE6_PERFORMANCE` JSON lines include authenticated HTTP timings. `evidence:benchmark` uses only a fresh temporary directory and the committed non-sensitive fixture; it reports real decoding/inference/native crypto/storage timings. Both are repeatable commands; results depend on host load and filesystem.

## Start a persistent local demonstration

1. Follow [local database, migration, writer and mTLS setup](phase5-verification.md#start-local-services), steps 1–4. Keep existing `.env` values and Docker volumes. Run migrations with the schema accounts; regular Attendance traffic must use `attendance_runtime`. Copy the database CA from your own running Compose instance. Production DB hostname verification remains separate.
2. Generate a key once into a new private directory. Set these absolute paths and key ID in the root `.env`; do not put private PEM text in the environment.

```bash
npm run evidence:keygen -w apps/attendance-service -- "$PWD/secrets/evidence-keys" evidence-2026-01
mkdir -p -m 700 secrets/evidence-storage
realpath secrets/evidence-keys/keys.json secrets/evidence-storage apps/attendance-service/models/ultraface-rfb-320.onnx
```

```dotenv
EVIDENCE_KEY_MANIFEST=/absolute/repository/secrets/evidence-keys/keys.json
EVIDENCE_ACTIVE_KEY_ID=evidence-2026-01
EVIDENCE_STORAGE_DIR=/absolute/repository/secrets/evidence-storage
EVIDENCE_MODEL_FILE=/absolute/repository/apps/attendance-service/models/ultraface-rfb-320.onnx
```

Storage/key directories must be 0700 and key files 0600. Preserve the private persistent storage and keys across restarts. The repository ignores `secrets/` and private key files. Do not store evidence under `apps/web/public`.

3. Verify the bundled detector before startup:

```bash
sha256sum apps/attendance-service/models/ultraface-rfb-320.onnx
```

Expected digest: `34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017`. No request-time model download occurs. `npm ci` permits the pinned ONNX Runtime install script; its CPU package was exercised on Linux x64/Node 26. Other deployment architectures require verification in Phase 8. Build before development startup so the reusable child-worker JavaScript exists:

```bash
npm run build
```

4. Start in three separate terminals from the repository root:

```bash
npm run dev:workforce
npm run dev:attendance
npm run dev:gateway
```

```bash
curl --fail http://127.0.0.1:3000/health
```

Missing keys, mismatched pairs or a bad model stop Attendance startup. If health fails, inspect sanitized startup logs; do not disable verification.

5. Provision your first HR admin and employee through [the existing password/email workflow](../README.md#configuration-and-first-hr-admin), then [publish a policy and assign the employee a valid shift](phase5-verification.md#provision-hr-an-employee-and-a-schedule). Existing employee accounts can be reused. HR alone creates employees. No Phase 6 seed command fabricates real accounts. Use independent HR/employee cookie jars. All local writes require the configured Origin.

## Submit and inspect actual photographs

These examples assume the default origin, port and an already assigned open shift. The examples use curl; `jq` is optional for reading response fields. Place your own login JSON (`email` and `password`) in private, ignored files `secrets/employee-login.json` and `secrets/hr-login.json`, with mode 0600, using an editor. Do not paste passwords/cookies into shared logs or command history. Use a consented JPEG/PNG photograph with a clear face, up to 5 MiB.

```bash
curl --fail-with-body -c secrets/employee.cookies \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/json' \
  --data-binary @secrets/employee-login.json http://127.0.0.1:3000/api/auth/login
curl --fail-with-body -b secrets/employee.cookies http://127.0.0.1:3000/api/attendance/current
curl --fail-with-body -b secrets/employee.cookies \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/octet-stream' \
  -H 'Idempotency-Key: local-real-check-in-001' --data-binary @/absolute/path/face.jpg \
  'http://127.0.0.1:3000/api/attendance/check-in?source=MANUAL'
```

Save the returned `sessionId` and `eventId`. An optional `workDate=YYYY-MM-DD` explicitly chooses the occurrence; the service still validates it. Repeat the identical command to demonstrate the exact original receipt and timestamp. A changed photo under that same key returns 409. A new key for an already recorded punch also conflicts.

For checkout replace `123` below with the returned session ID. CAMERA still requires the same technical checks and does not prove a live capture:

```bash
curl --fail-with-body -b secrets/employee.cookies \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/octet-stream' \
  -H 'Idempotency-Key: local-real-check-out-001' --data-binary @/absolute/path/face.jpg \
  'http://127.0.0.1:3000/api/attendance/check-out?source=CAMERA&sessionId=123'
curl --fail-with-body -b secrets/employee.cookies http://127.0.0.1:3000/api/attendance/history
```

As a local storage operator, inspect only the eight-byte magic to see that the files are envelopes, not viewable JPEGs. Do not publish object paths/content:

```bash
find secrets/evidence-storage -name '*.evidence' -type f -exec head -c 8 {} \; -quit
```

Expect `WFHEV001`. The automated suite also checks that sharp cannot decode stored objects as images and that authenticated decryption matches sanitized bytes.

Log in as HR and retrieve the **check-in event ID**, replacing `456`:

```bash
curl --fail-with-body -c secrets/hr.cookies \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/json' \
  --data-binary @secrets/hr-login.json http://127.0.0.1:3000/api/auth/login
curl --fail-with-body -b secrets/hr.cookies \
  --output secrets/decrypted-evidence.jpg \
  http://127.0.0.1:3000/api/hr/attendance/evidence/456/photo
curl --fail-with-body -b secrets/hr.cookies \
  http://127.0.0.1:3000/api/hr/attendance/evidence/456/audit
```

Open the private output JPEG locally. It is the sanitized photograph. The audit contains `PHOTO_ACCESSED` with HR's ID and the database time. An employee cookie on the same photo endpoint returns 403. Remove local decrypted demonstration copies when finished; backend online retention cannot delete copies downloaded by an authorized operator.

Review the manual check-in:

```bash
curl --fail-with-body -b secrets/hr.cookies \
  -H 'Origin: http://127.0.0.1:3000' -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: local-review-001' \
  --data '{"decision":"APPROVED","reason":"Photograph inspected in local demonstration"}' \
  http://127.0.0.1:3000/api/hr/attendance/evidence/456/review
curl --fail-with-body -b secrets/hr.cookies \
  http://127.0.0.1:3000/api/hr/attendance/evidence/456/reviews
```

One final APPROVED/REJECTED decision is allowed. A different decision/key cannot reverse it. History retains original attendance instants. CAMERA photos do not enter the manual queue.

To demonstrate rejection, use an employee/shift that has no punch yet and send text bytes or a valid landscape/uniform image without a face under a fresh key. Expect `400 INVALID_PHOTO` or `400 NO_FACE_DETECTED`, with no successful event/receipt. A successful punch's original key must still conflict if the new bytes differ; idempotency intentionally takes precedence over repeated image validation.

## Safe maintenance and checks

Use only the default dry run against a persistent local database until the operator has reviewed retention policy/output. Provision the dedicated maintenance login as documented in [evidence lifecycle](phase6-evidence.md#retention-operations). Do not demonstrate expiry by changing user data or host clocks. Use the disposable `test:phase6` command for physical purge/reconciliation/failure demonstrations.

```bash
npm run evidence:maintain -w apps/attendance-service -- --batch=100
npm run build
npm run lint
npm test --workspaces --if-present
npm run test:e2e -w apps/api-gateway
for app in api-gateway workforce-service attendance-service; do
  npm exec -w "apps/$app" -- tsc --noEmit -p tsconfig.json
done
npm run test:phase6 -w apps/attendance-service
npm run evidence:benchmark -w apps/attendance-service
npm audit --omit=dev
```

## Verification record

See the recorded results below. Performance is an assessment measurement, not a production-capacity claim. The 5,000-employee Phase 5 SQL benchmark still runs with synthetic photo metadata; the separate Phase 6 HTTP burst uses real image processing on synthetic employees, current Workforce authorization and pinned mTLS. Their latency numbers are not interchangeable.

Verified December 6, 2026 on Node 26.14.0 / OpenSSL 3.5.9, Nest core 12.6.3, TypeScript 6.0.3, TypeORM 1.1.4, mysql2 3.26.1, Vitest 4.1.12 and Oxlint 1.96.0. Web TypeScript remains 7.0.2. Host: WSL2 Linux 6.18.58.1, Intel i7-9750H, 12 logical CPUs. MySQL 8.4.13 used disposable tmpfs, 64 MiB InnoDB, TLS, no binlog/Performance Schema. Evidence used an actual WSL private temporary filesystem with fsync, not the database tmpfs.

All four workspace builds, all three backend no-emit TypeScript checks, Oxlint and gateway smoke passed. There are **144 passing tests** across the executed checks: 53 service unit tests (51 Attendance, one Gateway, one Workforce), 55 schema tests, one Attendance peer-guard test, four Workforce integration tests, 15 preserved Phase 5 tests, 15 new real Phase 6 integration tests and one gateway integration smoke test. Relative to the reported 87, this adds 42 evidence unit tests and 15 integration tests; the old normal-provider invalid-byte assertion now expects 400 instead of 503. No integrity/security tests were removed. The runner also verified compiled-service startup, the maintenance CLI dry run, default role-only grants, migration status and zero schema drift. Production dependency audit (`npm audit --omit=dev`) reported **zero vulnerabilities**; the initial complete install reported two low-severity development advisories, without unrelated upgrades.

The configured Workforce and Attendance development databases again refused read-only connections (`ECONNREFUSED`). Their applied histories remain unverified. All fixture writes, grants, destructive retention and recovery demonstrations used the disposable server. No existing user database, Docker volume, commit or remote branch was changed.

Intermediate runs caught fixture ID collisions with the earlier synthetic benchmark, a retention assertion that ignored preceding bounded receipt batches, and a tampering fixture that could accidentally replace a random byte with itself. These tests were corrected; final suite commands above passed. A heavily overlapping test run also exceeded Vitest's default five-second case timeout; final verification was rerun successfully. Cryptography was never weakened to make tests pass. Nest emits its known default DataSource registration warning when multiple test Nest apps share one process; compiled startup uses separate processes.

### Real HTTP evidence burst

Each row contains 24 check-ins, 24 checkouts and 24 HR retrievals on separate synthetic employees (72 completed operations), with the same public-domain 512×512 PNG (791,555 bytes). Both source classifications are exercised. Each request resolves current Workforce identity and uses pinned Attendance mTLS. Benchmark fixtures issue session rows directly after the suite separately verifies real login; per-request authentication remains real. Password hashing and fixture setup are excluded from burst timing. There are two reusable image workers and five writer connections. At each concurrency, the table reports latency including controlled backoff after capacity responses.

| Concurrent callers | Mixed completed ops/s | Backpressure responses | Check-in p50 / p95 / max ms | Checkout p50 / p95 / max ms | HR photo p50 / p95 / max ms |
|---:|---:|---:|---|---|---|
| 1 | 16.73 | 0 | 79.48 / 88.79 / 111.06 | 80.55 / 88.74 / 92.46 | 17.01 / 22.98 / 23.72 |
| 4 | 36.98 | 3 | 142.67 / 222.89 / 243.99 | 143.42 / 167.72 / 171.26 | 32.27 / 39.27 / 43.16 |
| 8 | 33.37 | 30 | 277.57 / 692.00 / 801.19 | 230.95 / 440.20 / 489.49 | 78.67 / 119.91 / 124.45 |
| 12 | 32.29 | 29 | 486.97 / 818.71 / 1144.52 | 331.93 / 692.55 / 755.82 | 156.33 / 187.04 / 190.11 |

All 288 logical operations completed, with zero terminal errors. Backpressure responses are real 503/429 outcomes retried by the harness, not hidden successful responses; an ordinary client must implement bounded retry. p99 with 24 samples equals the observed maximum and is not a reliable production tail estimate. The increased concurrency does not establish linear scaling. The earlier synthetic Phase 5 baseline excludes image work and uses a different path; do not infer a production regression ratio from those incompatible workloads.

Parent-process CPU totals (user+system) across the four bursts were 3.36s, 3.15s, 3.60s, 3.51s. Parent RSS samples were 196.7 MiB, 212.6 MiB, 246.1 MiB, 258.1 MiB. These cover the process hosting all three test Nest apps, **exclude both image child workers and MySQL**, and are not whole-system peak-memory measurements. Production/container CPU, native worker peak RSS and full deployment load remain Phase 8 measurements.

### Isolated real stages

Forty measured sequential samples after warmup, using the same image and actual local model, native crypto and private filesystem. Cold model-only initialization was 44.37 ms (excludes fork/DB/TLS/service startup). The in-process stage benchmark recorded 179.9 MiB RSS and 1.80s parent CPU across the measured work. Stage timings are not independent production service capacity.

| Stage | p50 ms | p95 ms | Observed max ms |
|---|---:|---:|---:|
| decode | 12.170 | 28.341 | 28.676 |
| inference | 9.657 | 19.265 | 20.793 |
| kemEncapsulate | 0.103 | 0.253 | 0.310 |
| kemDecapsulate | 0.058 | 0.114 | 0.194 |
| aesEncrypt | 0.137 | 0.371 | 0.412 |
| aesDecrypt | 0.097 | 0.201 | 0.238 |
| envelopeEncrypt | 0.278 | 0.743 | 3.484 |
| envelopeDecrypt | 0.294 | 1.091 | 1.390 |
| storageWrite | 18.161 | 26.840 | 28.192 |
| storageRead | 1.306 | 3.538 | 4.495 |

[Raw observed values and environment](phase6-measurements.json). Decode timing includes re-encoding; inference timing includes result evaluation, while 320×240 tensor preparation occurs between those timers. Full-envelope measurements include KEM, HKDF, AES and header work. AES-only timings use a correctly randomized authenticated construction in the isolated harness. Fsync publication is included in storage writes.

### Capacity estimate

This fixture normalized to **66,471 bytes**, with **68,257 bytes** per encrypted envelope (1,786-byte overhead for the benchmark key ID). At 5,000 employees × 2 photographs, 10,000 photos/work date consume about **0.683 GB / 0.636 GiB**. Thirty fully attended calendar dates retain 300,000 photos: **20.48 GB / 19.07 GiB**. A 30-calendar-day window containing 22 worked dates instead retains 220,000 photos: **15.02 GB / 13.98 GiB**. Working dates vary with weekends/holidays. These estimates exclude filesystem allocation, temporary files, DB/indexes, snapshots, backups and headroom; key-ID length also changes header overhead slightly.

The maximum 5 MiB normalized-image allowance is much larger than this fixture: 300,000 maximum-sized images alone approach **1.43 TiB**, plus envelope/filesystem overhead. Use representative consented camera photographs to budget production storage and alert thresholds. A successful small local burst does not measure deployment-scale capacity.

### Verification limits and handoff

Native round trips/tampering/rotation are tested, but no independent ML-KEM implementation/KAT interoperability run or formal FIPS module validation is claimed. Failure injection covers write/receipt/audit/commit-ack/unlink-state boundaries; actual power-loss, physical disk-full, malicious native-code exploits, all crash/network schedules and every filesystem/platform are not exhaustively verified. Rotation configuration is tested with retained keys; production backup restoration and disaster recovery still require an operator exercise. Detector acceptance is tested on one licensed face fixture and generated negative/orientation/multiple-face variants, not a representative employee accuracy study. Incomplete sessions use the same calendar eligibility query, though unusually late completed-session dependencies are the directly exercised physical-cleanup case.

Phase 7 can build camera permission/capture/retake/manual upload, employee history and HR monitoring/review against the [stable photo contract](phase7-photo-contract.md). Phase 8 must complete application containers/persistent mounts and OS resource limits, public HTTPS, production DB hostname verification, browser E2E, production-like load/storage/retention/backups and delivery CI. No React screens, liveness/identity recognition or production security certification are delivered in this phase.
