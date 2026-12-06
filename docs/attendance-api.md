# Attendance API

Employees use their existing Workforce session to see their assigned shifts, submit punches and read their own history. HR administrators can publish schedules, monitor recorded attendance and issue a final manual-evidence decision. The normal service returns `503 EVIDENCE_UNAVAILABLE` for an eligible new punch until Phase 6 implements photo preparation. Scheduling, reads, reviews of eligible retained metadata and verified receipt replay are implemented. The isolated demonstration exercises the full transaction with synthetic evidence. [Setup and verification](phase5-verification.md)

## Browser contract

All paths below start at the gateway. Use its session cookie on every request. Writes require the exact configured `Origin`. Use `application/json` for administration and reviews. For punches send `application/octet-stream` with 1 byte through 5 MiB of actual photo content. The transport limit is a Phase 5 assumption. Phase 6 will decode JPEG/PNG and apply image-specific limits. The JSON limit remains 16 KiB. Protected responses use `Cache-Control: no-store`.

Punches and reviews require `Idempotency-Key`, a case-sensitive HTTP token of 1–128 visible ASCII bytes without spaces. Generate a fresh random key per intended operation and keep the same key and input until its outcome is known. Send no identity headers. Calendar dates use `YYYY-MM-DD`. UTC instants include six fractional digits and a trailing `Z`. IDs are positive unsigned 32-bit integers.

| Employee route | Request and response |
|---|---|
| `GET /api/attendance/current` | `{asOf, shifts}` for the local start date and any still-open overnight occurrence from the previous date. Each entry includes planned bounds, source assignment/policy, zone and grace. An unpunched occurrence has `id: null` and `NOT_CHECKED_IN`. An empty array means there is no relevant assignment. |
| `POST /api/attendance/check-in?source=MANUAL&workDate=2024-02-29` | Binary body. `source` is `CAMERA` or `MANUAL`. Optional `workDate` chooses among eligible occurrences. Returns the immutable event receipt with HTTP 200. |
| `POST /api/attendance/check-out?source=CAMERA&sessionId=41` | Binary body. Supply the original session ID from check-in or history. Returns its checkout event receipt with HTTP 200. |
| `GET /api/attendance/history` | Page of the caller's saved sessions and their derived metrics. |
| `GET /api/attendance/sessions/:id` | Session summary with `events` in ID order, including photo metadata, separate technical, storage and review states, and any decision and reason. Another employee's session receives 404. |

| HR route under `/api/hr/attendance` | Request and response |
|---|---|
| `GET /` | Page of saved sessions. Adds a current Workforce employee summary (`id`, `employeeNumber`, `fullName`, `isActive`) or `null` for a missing directory reference. Inactive employees retain their records. |
| `GET /sessions/:id` | Session detail across employees. |
| `GET /evidence/pending` | Paginated actionable manual evidence with its employee summary, validated, stored, unexpired and awaiting a decision. |
| `GET /evidence/:eventId` | Metadata and review status. The evidence ID is its attendance event ID. |
| `GET /evidence/:eventId/reviews` | `{items}` containing zero or one immutable decision. |
| `POST /evidence/:eventId/review` | `{"decision":"APPROVED","reason":"Desk and employee visible"}`. `REJECTED` is also supported. Both decisions require a trimmed, nonblank reason of up to 500 Unicode code points. Returns 200 with `eventId`, `reviewerEmployeeId`, `decision`, `reason` and DB-assigned `decidedAt`. |
| `GET /policies`, `POST /policies` | List a page or publish an immutable policy identified by `code` and `version`. The POST fields appear below. Returns 201 with `{id}`. |
| `GET /employees/:employeeId/assignments`, `POST /employees/:employeeId/assignments` | Inspect a page or assign `{policyVersionId,effectiveFrom,effectiveUntil?}`. A null or omitted end leaves the assignment open. Creation uses the active employee's verified Workforce timezone and returns 201 with `{id}`. |
| `POST /employees/:employeeId/assignments/:id/close` | `{effectiveUntil}` shortens the range from a future local date. Returns 200 with `{id,effectiveUntil}`. |

A normal working schedule can be published as follows. `code` accepts 1–32 uppercase letters, digits, underscores or hyphens. `version` is 1–65535. Use whole local seconds and a grace of 0–65535 whole minutes. `endDayOffset` is 0 for a same-day end and 1 for a next-day end. A shift lasts more than zero and at most 24 planned hours.

```json
{"code":"NORMAL","version":1,"localStart":"08:00:00","localEnd":"17:00:00","endDayOffset":0,"graceMinutes":5}
```

### Monitoring and pagination

Pages are `{items,nextAfterId}`. Supply the last `nextAfterId` as `afterId` with the same filters until the cursor is null. The default limit is 50, with a maximum of 100. Sorting uses ascending session, policy, assignment or event primary key. Each request reads current committed data. Pages do not freeze a multi-request report.

Employee history and HR monitoring accept inclusive local `from` and `through` dates, `status=CHECKED_IN|COMPLETED`, `punctuality=ON_TIME|LATE`, `source=CAMERA|MANUAL` and `reviewStatus=PENDING|APPROVED|REJECTED`. Combined photo filters apply to the same event. HR can also filter by saved `departmentId` and either `employeeId` or an exact Workforce `employeeNumber`. An unknown employee number returns 404. For example, `GET /api/hr/attendance?from=2024-02-01&through=2024-02-29&departmentId=3&status=COMPLETED&limit=50` returns up to 50 matching historical sessions. Each returned HR page uses at most one batch lookup for current employee display details, plus a lookup if filtering by number.

History and monitoring list persisted sessions. The current-shift view derives an assigned day without a punch. There is no automatic absence classification or employee-by-calendar-day register.

### Response examples

A check-in receipt contains only immutable event fields. A successful authenticated replay returns the same body and status.

```json
{"eventId":70,"sessionId":41,"eventType":"CHECK_IN","submittedAt":"2024-02-29T13:05:00.000000Z"}
```

The corresponding completed history row can look like this.

```json
{
  "id":41,"employeeId":7,"workDate":"2024-02-29","departmentId":3,
  "assignmentId":9,"policyVersionId":2,"workTimezone":"Asia/Jayapura","graceMinutes":5,
  "plannedStartUtc":"2024-02-29T13:00:00.000000Z","plannedEndUtc":"2024-02-29T21:00:00.000000Z",
  "checkedInAt":"2024-02-29T13:05:00.000000Z","checkedOutAt":"2024-03-01T01:05:00.123456Z",
  "status":"COMPLETED","punctuality":"ON_TIME","elapsedMicroseconds":"43200123456"
}
```

Failures include an HTTP status, a stable `code` and a human-readable `message`. For example, a reused key with different semantic input returns the following body.

```json
{"statusCode":409,"code":"KEY_CONFLICT","message":"Request key was used with different input"}
```

| Status | Examples |
|---|---|
| 400 / 413 / 415 | Invalid date, unknown punch field, invalid ID or key, oversized body, incorrect media type. |
| 401 / 403 | Missing or invalid session (`SESSION_REQUIRED`), insufficient role (`HR_REQUIRED`) or refused origin. |
| 404 | Missing resource or another employee's session (`NOT_FOUND`). |
| 409 | `NO_OPEN_SHIFT`, `AMBIGUOUS_SHIFT`, `PUNCH_EXISTS`, `CHECK_IN_REQUIRED`, `CLOCK_ORDER`, `KEY_CONFLICT`, `RECEIPT_EXPIRED`, `ASSIGNMENT_OVERLAP`, `REVIEW_FINAL` or `EVIDENCE_INELIGIBLE`. |
| 503 | Unavailable verified identity or service channel, exhausted transient lock retries, unverifiable receipt or unavailable photo preparation. |

## Identity, schedule and punch time

The gateway extracts exactly one valid browser session cookie and constructs a fresh `GET /internal/auth/me`, including for browser POST requests. Workforce checks its service key and the hashed session's expiry, revocation and active employee, returning the current role and department. Existing Workforce role-change and revocation rules apply. Verified identity is a per-request snapshot. Permission changes take effect on subsequent requests.

Gateway → Attendance uses TLS 1.3 with a private CA, server hostname/SAN verification and required client certificates. Attendance pins the gateway leaf certificate and verifies an active actor and the operation's role or ownership before serving data. The gateway creates an allowlisted set of outbound headers containing the verified actor, the request key if supplied, and the verified target timezone for assignment creation. The browser cookie and Workforce key stay on their own hops. The gateway has no DB credentials in its service contract. [Local certificate and grant setup](phase5-verification.md)

```mermaid
sequenceDiagram
    actor E as Employee
    participant G as Gateway
    participant W as Workforce
    participant A as Attendance
    participant D as Attendance MySQL
    E->>G: Photo bytes, source, optional workDate, key and session cookie
    G->>W: GET /internal/auth/me with service key and session
    W-->>G: Current active employee and role
    G->>A: mTLS plus verified actor, photo, target and key
    A->>D: Employee lock, transaction and receipt lookup
    alt Matching retained receipt
        D-->>A: Original event ID and official instant
    else New eligible check-in
        A->>D: Resolve assignment and create or lock session
        alt Prepared private evidence available
            A->>D: Insert event, recheck its instant, insert metadata and receipt, commit
        else Normal Phase 5 provider
            A->>D: Roll back
            A-->>G: 503 EVIDENCE_UNAVAILABLE
        end
    end
```

Assignments use an inclusive start and exclusive end. Policies are versioned by publishing a new row and assigning that version. The assignment's IANA zone governs the shift, even after a Workforce transfer. Session creation saves the assigned zone, policy, grace, planned UTC bounds and current department.

Check-in opens at midnight on the scheduled local start date and closes at the planned end, exclusively. An overnight occurrence remains eligible after midnight. If yesterday's overnight shift and today's early-arrival window both apply, send an explicit `workDate`. The service reads the MySQL clock before resolving the shift and checks eligibility again using the inserted event's official `DATETIME(6)`. A boundary crossing that changes the selected occurrence rolls back the transaction.

```mermaid
sequenceDiagram
    actor E as Jayapura employee
    participant A as Attendance
    participant D as Attendance MySQL
    E->>A: Check in for Feb 29 22:00 WIT shift
    A->>D: Save Feb 29 session and CHECK_IN
    A-->>E: Original session ID
    E->>A: Check out Mar 1 using that ID
    A->>D: Lock employee, verify ownership and original check-in
    A->>D: Record CHECK_OUT on Feb 29 session at DB time
    A-->>E: Same session ID with new event ID and UTC instant
```

A checkout can follow pending or rejected evidence, or arrive after the planned end. It requires the original retained session and a DB event time at or after check-in. An incomplete session stays open. Employer policy still needs to address exceptionally late checkouts and stale incomplete sessions.

Lateness is `check-in > planned start + saved grace`. At the grace boundary, the employee is on time. MySQL calculates `TIMESTAMPDIFF(MICROSECOND, check-in, checkout)` and returns it as an exact decimal string. An incomplete pair has null elapsed duration. The API applies no display rounding. A future UI can round a copy for presentation. From 08:00 to 17:00 the elapsed interval is 32,400,000,000 microseconds, or nine hours. Net hours, unpaid breaks, overtime entitlement, early departure and full-day thresholds require employer policy. A photo and a completed pair establish neither continuous work nor identity, liveness or location.

## Concurrency and retry

Scheduling changes and punches acquire one employee-scoped MySQL named lock on a pinned query runner before starting a READ COMMITTED transaction. Session reads also take a shared row lock. The exclusive employee lock serializes all conflicting runtime session writers, including the first session and first effective assignment when no row exists yet. The service holds that lock through commit or rollback and releases it before returning the connection. Review transactions lock the photo row for update and recheck the receipt after waiting. Relevant unique constraints cover the employee/work date, session/type, photo, decision and receipt. Lock waits are bounded at two seconds, with at most three transaction attempts for contention, deadlock or a receipt insertion race. [MySQL named locks](https://dev.mysql.com/doc/refman/8.4/en/locking-functions.html) and [InnoDB locking reads](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html)

```mermaid
sequenceDiagram
    participant X as First submission
    participant D as Attendance MySQL
    participant Y as Concurrent retry
    X->>D: Lock employee and check receipt
    Y->>D: Wait for same employee lock
    X->>D: Commit session, event, photo and receipt, then release
    Y->>D: Acquire lock and compare scoped key and fingerprint
    alt Same payload
        D-->>Y: Original immutable result
    else Same key with different payload or second punch with different key
        D-->>Y: Conflict
    end
```

The receipt PK scopes a key to actor and operation. Attendance hashes a versioned, ordered JSON array with SHA-256. Punch inputs are the requested date/session (or null), source and server digest of the exact bytes. Review inputs are event ID, decision and trimmed reason. Replays authenticate with Workforce and use immutable event or review fields. They bypass staging, mutable eligibility checks and duplicate audit writes.

The retry window is 24 hours from the MySQL instant at first receipt insertion. Replaying never extends it. An expired retained key returns 409. After cleanup, its previous use may be unknowable. Use new keys for new operations and inspect history after an uncertain result outside the window. Phase 6 should delete expired receipts in bounded, indexed `expires_at` batches with a separate retention login. Receipt expiry runs independently of attendance retention.

## Manual review and Phase 6 evidence

```mermaid
sequenceDiagram
    actor H as HR administrator
    participant G as Gateway
    participant A as Attendance
    participant D as Attendance MySQL
    H->>G: Decision, reason and request key
    G->>A: Verified current HR identity over mTLS
    A->>D: Check receipt, lock photo, recheck receipt
    A->>D: Verify MANUAL, PASSED, STORED, unexpired and no decision
    A->>D: Insert decision at DB time, REVIEW_DECIDED audit and receipt
    A->>D: Commit all three
    A-->>H: Immutable decision and decision instant
```

Manual evidence is pending until a final decision exists. Camera evidence has null manual-review status. Review eligibility also depends on technical validation, availability and expiry. Rejecting evidence leaves the original event, employee, timestamp, photo and schedule intact. Metadata reads return no object identifier and produce no `PHOTO_ACCESSED` audit.

The production DI binding uses `UnavailableEvidence`. Phase 6 must implement `EvidencePreparation.prepare(bytes, source)` with actual decoding, face-presence checks, private storage and an authentic ML-KEM-768 and authenticated-encryption envelope. It returns the digest of the submitted bytes, source, decoded media type and dimensions, byte length, unique private 16-byte object ID, PASSED/STORED state and real envelope version/key reference. Attendance verifies the returned shape and byte digest before writing. The digest contributes to the receipt fingerprint. The object holds the envelope. The SQL event insert supplies the retention anchor. [Evidence preparation contract](../apps/attendance-service/src/attendance/evidence.ts)

Stage each attempt under its own private object ID. Verify durable ciphertext before returning prepared metadata. Bound the provider's work, since preparation currently runs under the employee lock. The transaction inserts metadata and sets expiry to the original event instant plus 30 UTC days. A DB rollback leaves external objects under storage control. A retry after a lost commit acknowledgement first resolves the receipt. A reconciler must wait for in-flight attempts to finish, check committed references and ownership, and delete only abandoned objects. Never delete a concurrent winner's referenced object. An idempotent provider may reuse its own verified preparation across a known SQL rollback.

For protected content retrieval in Phase 6, verify the current actor and HR permission or employee ownership, lock/check metadata, enforce technical/storage eligibility and the original expiry, authenticate the envelope, then durably audit authorized content access before releasing bytes. Define failure handling for interrupted delivery. Actual retrieval, decryption and purge workers belong to Phase 6. Photo expiry never extends on review. Metadata retention is 12 **calendar months** from the saved local work date, with the eligibility boundary at local midnight in the saved zone. Capacity estimates of 5,000 employees and up to 10,000 photos per fully attended date, along with retention windows, remain engineering assumptions. [Schema and retention anchors](attendance-schema.md)

