# Attendance database

A shift belongs to the employee and the **local date it starts**. A Jayapura shift from 22:00 on February 29 to 06:00 on March 1 has one February 29 session. Both punches refer to it. HR can read the log and review evidence. A review has its own timestamp.

## Tables and lookup paths

```mermaid
erDiagram
    shift_policy_versions ||--o{ shift_assignments : schedules
    shift_assignments ||--o{ attendance_sessions : supplies_context
    attendance_sessions ||--o{ attendance_events : groups
    attendance_events ||--o| photo_evidence : documents
    photo_evidence ||--o| evidence_reviews : receives
    attendance_events ||--o{ attendance_receipts : identifies_result
    photo_evidence ||--o{ evidence_audit : records_action
```

The diagram shows database cardinalities. Phase 5 commits exactly one photo metadata row per event. All foreign keys stay within Attendance and restrict deletion and key updates.

| Table | What a row records | Keys and intended reads |
|---|---|---|
| `shift_policy_versions` | Policy code and version, local start and end, end-day offset (0 or 1), lateness grace in minutes. Publish a change as a new version. | Unique code/version. Clock and duration checks allow a positive span up to 24 hours, including equal clocks with offset 1. |
| `shift_assignments` | Workforce employee ID, policy version, assigned IANA zone and a local date range. The start is inclusive, the optional end exclusive. | Unique employee/start supports an as-of lookup. The policy index supports its FK. The unique id/employee/version tuple is the target of the occurrence FK. |
| `attendance_sessions` | Assignment, employee, policy version, local work date, planned UTC start/end, and department ID, zone and grace at creation. | Unique employee/work date serves history. Work date alone and department/work date serve HR date-range scans. The composite FK prevents mixing another employee or policy into an assignment. Planned duration is positive and at most 24 hours. |
| `attendance_events` | One authoritative CHECK_IN or CHECK_OUT and its server submission instant. | Unique session/type caps the pair at two. A session with only check-in remains incomplete. |
| `photo_evidence` | Event ID doubles as photo PK. A unique random 16-byte object key names private storage (hex-encode it at the storage boundary). Media type, positive bytes and dimensions describe the decoded input. Source, validation and storage are independent. | Source/event ID with a PK anti-join to reviews supports the manual queue. Storage state/expiry serves bounded purge batches. |
| `evidence_reviews` | One final decision per photo, Workforce reviewer ID, decision instant and required reason. | Event ID is both PK and FK to the photo. For manual evidence, no decision row means pending. Camera evidence has no manual decision. |
| `attendance_receipts` | Actor employee ID, operation, case-sensitive request key (1–128 bytes), 32-byte payload fingerprint, original result event ID and UTC expiry. A review result uses its photo's event ID. | Composite PK scopes retries to actor/operation/key. Indexes support result lookup and expiry. |
| `evidence_audit` | Actor employee ID, evidence event ID, action and UTC timestamp for a decision or an authorized photo access. | Event/time index serves the per-photo trace. |

Employee, department and reviewer IDs match Workforce's `INT UNSIGNED` keys. All IDs fit exactly in TypeScript numbers and JSON, including 4294967295. Workforce remains the authority for external IDs. Attendance stores no employee directory or credentials.

## Time and retention

The normal schedule is 08:00–17:00. Policies may specify other times and grace. The project supports Asia/Jakarta, Asia/Makassar and Asia/Jayapura. Each employee has at most one shift starting per work date, one check-in and one checkout. Split shifts and break punches are outside this assessment.

MySQL uses UTC `DATETIME(6)` for instants. Compose sets the session zone to `+00:00`. mysql2 uses `timezone: 'Z'` and reads `DATE` as a calendar string. The event, review and audit entities omit the time columns on insert so the database clock supplies them. Attendance assigns official punch times in MySQL. JavaScript Date projections have millisecond precision. Use SQL arithmetic or `DATE_FORMAT(..., '%Y-%m-%dT%H:%i:%s.%fZ')` for exact elapsed time and six-digit UTC receipts. Avoid reading a Date and writing it back to an authoritative instant.

Recorded elapsed time is checkout minus check-in. The normal shift spans nine elapsed hours. An eight-hour net day requires a break rule. Net hours, unpaid breaks, overtime and full-day thresholds remain open employer policies.

| Engineering assumption | Anchor and example |
|---|---|
| 5,000 employees | At most 10,000 punches/photos per fully attended work date. Capacity still needs measurement. |
| Photo bytes for 30 days | Expiry is the original event instant plus 30 UTC days. A February 29, 2024 punch at 13:01:02.123456Z expires March 30 at that instant of day. Review does not extend expiry. Confirm object deletion, then mark its metadata PURGED. Keep the event, photo metadata, review and audit. |
| Attendance metadata for 12 calendar months | First eligible at local midnight on `DATE_ADD(work_date, INTERVAL 12 MONTH)` in the saved zone, including incomplete shifts. MySQL clamps February 29, 2024 to February 28, 2025. March 1, 2023 advances to March 1, 2024 across leap day (366 days). Delete eligible dependent metadata in FK order. |
| Retry window | 24 hours from the database instant at receipt insertion. An expired retained key conflicts. Phase 6 can retire expired receipts independently of attendance metadata. |

Retention windows still require employer confirmation.

## Runtime ownership and transactions

The Attendance process connects as `attendance_runtime` with the scoped `attendance_writer` role. Operators run migrations through the separate schema account. Column grants reserve official punch, decision and audit times for MySQL, and limit updates to assignment closure and evidence lifecycle. [Runtime grant setup](database.md#attendance-runtime-grants)

Phase 5 implements employee-scoped serialization for assignments and punches, atomic event/photo/receipt writes, row-locked manual review and immutable-result replay. The gateway resolves current Workforce identity and sends its verified projection over mTLS. [API, sequences and transaction rules](attendance-api.md)

## Evidence contract implemented in Phase 6

Camera or manual describes acquisition. Technical validation starts PENDING. Inspect actual image bytes, decoded type, dimensions and sizes, and enforce face presence for submitted images, including non-live captures. Face presence establishes neither identity nor liveness, location or continuous work. The bounded media types are JPEG and PNG. Manual uploads also require HR review. Camera evidence receives no automatic HR approval.

STAGED reserves a private object key. STORED requires PASSED validation, a positive envelope version and a nonblank key identifier. These fields describe an envelope carried with the private object. Phase 6 implements the native ML-KEM-768 and authenticated-encryption envelope, private key files, audited retrieval and expiry. Decoded input metadata stays in these columns; sanitized-output metadata is authenticated in the envelope. No forward migration was needed. [Implementation](phase6-evidence.md). Keys, tokens, URLs and image bodies have no columns here. The migration seeds no photos or crypto descriptors.

MySQL and private object storage have separate commit boundaries. Stage privately, verify the object, finalize its metadata and reconcile abandoned objects, failed commits and interrupted purges. Recheck expiry on access even if a deletion job is late.

## Phase 4B verification record

Verified on December 5, 2026 with Node 26.14.0, npm 12.2.3, NestJS core 12.6.3, TypeORM 1.1.4, mysql2 3.26.1, Vitest 4.1.12 and MySQL Community Server 8.4.13. The backend uses TypeScript 6.0.3 and the web workspace uses 7.0.2.

| Command executed | Result |
|---|---|
| `npm run test:schema -w apps/attendance-service` | Disposable InnoDB over CA-validated TLS. 55 schema tests and one Nest service smoke test passed. The writer-role checks exercised allowed inserts and denied changes to historical facts. |
| `npm run migration:show`, `npm run migration:run`, `npm exec -- typeorm schema:log -d dist/database/data-source.js` | Executed inside the Attendance workspace by the disposable runner after up/down/up. The CLI marked the migration applied, reported no pending migrations and proposed zero schema changes. |
| `npm run build` | All four workspaces built, including the web TypeScript build. |
| `npm exec -w apps/attendance-service -- tsc --noEmit -p tsconfig.json` | Passed. The same command with `-w apps/api-gateway` and `-w apps/workforce-service` also passed. |
| `npm run lint` | Oxlint passed across the workspaces. |
| `npm test --workspaces --if-present` | Three service unit tests passed. The web scaffold has no test script. |
| `npm run test:e2e -w apps/api-gateway` | One gateway smoke test passed. |
| `npm run migration:run -w apps/workforce-service` followed by `WORKFORCE_PHASE4_E2E=1 npm run test:e2e -w apps/workforce-service` | On a separate disposable TLS database with the Workforce sources, built gateway and that server's CA in a temporary checkout, both Workforce migrations applied and all four integration tests passed. Coverage includes employee CRUD, reset, role changes and session revocation at Workforce. |

Read-only connection attempts to both configured development databases returned `ECONNREFUSED`. Compose had no running project service or matching project volume here. Their applied histories remain unknown. All DDL, fixture writes, role provisioning and rollback checks for this verification used disposable databases.

Earlier test runs exposed a failed CA copy from Docker tmpfs, a connection timeout while running multiple suites, a mysql2 comparison returned as a string and unsupported object expansion in a fixture insert. The final runner reads the public CA inside the new container, runs the database suites serially, and binds fixture columns and values individually. Phase 5 subsequently verified runtime concurrency, revocation through the gateway and preliminary backend performance. [Phase 5 verification record](phase5-verification.md)
