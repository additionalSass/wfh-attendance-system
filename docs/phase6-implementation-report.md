# Phase 6 implementation report

Phase 6's bounded backend scope is implemented and verified on disposable TLS MySQL 8.4.13. Production deployment, representative detector accuracy, full recovery drills and deployment-scale capacity are qualified below. React remains Phase 7. No commits or pushes were made; configured development databases refused read-only connections and no active data or user volumes were changed.

## Important files

| Files | Result |
|---|---|
| `apps/attendance-service/src/evidence/image.ts`, `image-worker.ts`, `workers.ts` | Strict sharp decoding/sanitization, pinned local UltraFace inference and reusable deadline-bound child processes |
| `apps/attendance-service/models/` and `test/fixtures/` | Integrity-pinned MIT model, license/provenance and public-domain NASA fixture |
| `apps/attendance-service/src/evidence/crypto.ts` | Native ML-KEM-768, HKDF-SHA-384, AES-256-GCM, canonical authenticated version-1 envelope, retained key ring |
| `apps/attendance-service/scripts/generate-evidence-key.mjs` | Explicit secure key generation and non-overwriting key-ID registration |
| `apps/attendance-service/src/evidence/storage.ts`, `service.ts` | Private sharded filesystem, fsync/atomic publication, object leases, outcome settlement, HR retrieval/audit |
| `apps/attendance-service/src/evidence/maintenance.ts`, `maintenance-cli.ts` | Bounded dry-run/apply retention, separate role-only account, receipt cleanup, FK-order metadata cleanup, reconciliation cursor |
| Attendance `attendance-writes.ts`, `transaction.ts`, `evidence.ts`, `controllers.ts`, `attendance-reads.ts` | Preparation outside SQL transactions, repeated temporal checks, original-byte fingerprints/replay, object-authenticated immutable review, photo/audit routes |
| Gateway `attendance-client.ts`, `attendance.controller.ts`, `http.ts`, `upload-budget.ts`; Attendance `main.ts`, `attendance/upload-budget.ts` | Existing Workforce/current-session and pinned mTLS routing preserved; binary HR response forwarding and bounded upload buffers/rate |
| `infrastructure/mysql/attendance-maintenance.sql`, `provision-attendance-maintenance.sh` | Restricted SELECT/DELETE and lifecycle-only UPDATE retention role; runtime retains no DELETE |
| `pipeline.spec.ts`, `phase6-workflow.e2e-spec.ts`, `disposable-mysql.sh`, `benchmark-evidence.mjs` | Real model/crypto/filesystem tests, disposable full backend and failure/concurrency/retention checks, real timing measurements |
| Root `.env.example`, manifests/lockfile and README; Phase 6/7 docs | Validated configuration, pinned dependencies, demonstration, envelope spec, key/retention operations, threat model and frontend handoff |

Only two direct runtime dependencies were introduced: **sharp 0.35.6** for actual decoding/sanitization and **onnxruntime-node 1.31.1** for local CPU inference. Their transitive packages and ONNX Runtime's version-specific install-script permission are locked. No crypto dependency, new service or infrastructure platform was added. Node 26.14.0 / OpenSSL 3.5.9 provides real standardized ML-KEM APIs; no framework/runtime upgrade was performed. UltraFace RFB-320 opset 9 remains an older pinned model executed by the maintained ONNX runtime, with default confidence 0.9 and a checked SHA-256. Model licensing, provenance and detection limits are documented.

Version-1 envelopes carry algorithm/version/key identifiers, object/input/sanitized context, the KEM ciphertext, salt and nonce, followed by encrypted JPEG bytes and a GCM tag. Canonical header/prefix AAD and object-bound HKDF prevent undetected substitution. PEM private keys live in separate 0700/0600 storage, never MySQL/objects/frontend. Startup checks every retained pair. New photos use the explicit active ID; rotation retains older decryption keys. No startup key generation or weaker fallback exists.

Published encrypted objects precede event/photo/receipt commit. A per-object MySQL named lease coordinates preparation and reconciliation; post-outcome association checks preserve uncertain successful commits. Known unreferenced attempts are deleted; unresolved outcomes defer cleanup. Retention serializes photo access/review/purge, confirms unlink before PURGED, preserves metadata/decisions/audits, defers parent deletion while retained photos/receipts depend on it, and deletes only expired receipts. Reconciliation rotates through 256 shards with a one-hour minimum grace and reference/lease checks. Maintenance is explicitly invoked and ready for operator cron scheduling; no schedule was installed on the user's system.

There are **no forward migrations and no changes to ordinary writer grants**: existing metadata holds decoded input semantics and version/key references, while normalized-output context belongs in the authenticated object envelope. The separate maintenance role/login is new. Services still use owned databases, UTC DATETIME(6), synchronize:false and immutable attendance facts.

## API compatibility and tradeoffs

The Phase 5 raw binary/query/idempotency contract and receipt shapes remain. Normal new punches now process real photos. New HR-only `GET /api/hr/attendance/evidence/:eventId/photo` returns sanitized JPEG after committed audit; `GET .../:eventId/audit` returns a bounded trace. New photo-specific technical/expiry/backpressure errors are in the [frontend contract](phase7-photo-contract.md). Old receipt replay skips inference/storage even if those dependencies later fail. Manual decisions stay immutable; availability/authentication is checked before a new decision. HR gets no timestamp-edit, photo-replace or deletion API.

Expensive work holds employee serialization but no SQL row locks; a five-connection writer pool and two workers intentionally use backpressure. MySQL assigns the official punch after processing, so latency affects lateness/shift boundaries. Input metadata remains distinct from stored JPEG metadata. Filesystem publication requires hard-link/fsync semantics. Face/source labels do not establish identity, liveness or camera provenance. Deployed multi-instance operation requires the same MySQL lock domain and shared private persistent storage; this phase verifies a single local service instance.

## Verification

Exact executed commands and detailed results are in the [verification guide](phase6-verification.md), with [raw performance values](phase6-measurements.json). Final checks passed: all workspace builds, three backend no-emit TypeScript checks, repository Oxlint, 53 service unit tests, gateway smoke and the disposable suites (55 schema, one Attendance guard, four Workforce, 15 Phase 5, 15 Phase 6). **144 total tests**, preserving the original 87 with one obsolete unavailable-provider expectation updated. Production dependency audit returned zero vulnerabilities. The maintenance CLI dry run, schema up/down/up, zero schema drift and writer/maintenance separation were also exercised.

```bash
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

Real HTTP workload: 24 check-ins + 24 checkouts + 24 audited retrievals per row, 288 completed operations across four levels. The client retries bounded capacity responses with identical keys. Latency includes those retries; zero terminal errors does not mean zero backpressure responses.

| Concurrency | Completed mixed ops/s | Capacity retries | Check-in p95 ms | Checkout p95 ms | HR retrieval p95 ms |
|---:|---:|---:|---:|---:|---:|
| 1 | 16.73 | 0 | 88.79 | 88.74 | 22.98 |
| 4 | 36.98 | 3 | 222.89 | 167.72 | 39.27 |
| 8 | 33.37 | 30 | 692.00 | 440.20 | 119.91 |
| 12 | 32.29 | 29 | 818.71 | 692.55 | 187.04 |

The stage run measured 40 actual model/crypto/storage samples and cold model initialization separately. The observed sanitized JPEG was 66,471 bytes and envelope 68,257 bytes: 300,000 photographs over 30 fully worked calendar dates imply about 19.07 GiB before filesystem/DB/backups/headroom; 22 worked dates imply about 13.98 GiB. Maximum-sized photos require a much larger budget. This is a fixture-derived estimate, not measured production capacity.

## Unverified checks and limitations

Development database migration histories remain unverified because both read-only connections returned ECONNREFUSED. Verification used the documented disposable runner. Intermediate fixture collisions, bounded-batch assertions and an occasionally unchanged tamper fixture were corrected; a concurrent heavily loaded run exceeded a test timeout, followed by passing final commands. No significant test was removed. The known multi-app default DataSource test warning remains; three-process compiled startup passes.

No independent ML-KEM KAT/interoperability implementation or formal FIPS certification is claimed. Actual power loss/disk-full, every network interruption schedule, non-Linux-x64 deployment, backup restore, representative employee detection accuracy and whole-system/native-worker peak resource use remain unverified. Recovery tests exercise actual SQL/object writes with controlled failures at defined boundaries, including a real COMMIT followed by a simulated lost acknowledgment. Unlink is not guaranteed secure erasure of SSD/snapshot/backup copies. In-memory plaintext and keys are accessible to a compromised running Attendance process. JavaScript/native memory zeroization is best effort. Rate limits are per instance, and V8 heap limits do not bound all native allocations. The existing local **database** hostname-verification exception remains; gateway mTLS verification was preserved.

Phase 7: implement employee/HR React flows against the [stable contract](phase7-photo-contract.md), including permission/capture/retake/manual upload, history/monitoring/review. Phase 8: containers and persistent secret/storage mounts, public HTTPS, production DB hostname verification, OS resource limits, representative load/retention/backup drills, browser E2E, CI and final delivery. Phase 6 is implemented for the bounded assessment with these explicit production/validation qualifications.
