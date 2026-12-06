> Phase 6 supersedes the original unavailable-photo behavior described in this historical record. Complete the [additional evidence setup](phase6-verification.md) before starting the current Attendance service. `test:phase5` now generates temporary evidence keys for startup and expects invalid synthetic bytes to be rejected by the normal provider.

# Run and verify Phase 5

## Disposable demonstration

From the repository root, with Node 26.14.0, Bash, OpenSSL and Docker running:

```bash
npm ci
npm run test:phase5 -w apps/attendance-service
```

The runner starts a new MySQL 8.4 container on a random loopback port with a temporary data directory, fresh credentials, CA-validated TLS and UTC sessions. It verifies its database, server UUID and accounts, applies and checks migrations, exercises the restricted writer, and starts the compiled services. It also runs the Phase 4A authentication/employee suite. It removes the container it created on exit. Development Compose can stay stopped.

In the verbose Phase 5 results, look for these demonstrations:

1. **Browser check-in.** The HTTP suite accesses the real gateway and Workforce, publishes a policy, creates an assignment and checks `NOT_CHECKED_IN`. The normal Attendance implementation returns `503 EVIDENCE_UNAVAILABLE`. A separate test Nest instance injects synthetic evidence and accepts check-in. A replay sent back to the normal service returns the original receipt.
2. **Overnight checkout.** The business suite sets only its isolated MySQL connection clock. A Jayapura shift on February 29 starts at 22:00 local time. The check-in lands exactly on its five-minute grace boundary. HR rejects the manual proof. Checkout the following day returns the original session. Its history has `workDate=2024-02-29` and `elapsedMicroseconds="43200123456"`. Other cases exercise a one-microsecond late arrival, a missing checkout, and an event crossing midnight or the planned end while preparing evidence.
3. **Duplicates and rollbacks.** Concurrent first punches and final reviews exercise independent connections. The receipts preserve IDs and instants. Tests count events, photos, receipts and audits after collisions and induced SQL failures. Two review transactions synchronize immediately before inserting the same scoped receipt on different photos. A real InnoDB deadlock and a held employee lock exercise bounded retries.
4. **HR review and monitoring.** The HTTP suite filters a session by employee number, approves its manual photo, reads review history and checks out using the returned ID. The business suite also covers rejection, ineligible evidence and immutable decisions. Revocation, expiry, inactivity, unauthorized ownership, wrong origin, wrong server hostname, missing client certificate and a different CA-signed client identity all have live tests.
5. **Performance.** The last JSON lines give environment, p50/p95/p99, throughput, errors and EXPLAIN plans. The benchmark invokes service methods with the runtime writer pool and synthetic evidence. The HTTP suite exercises authentication and mTLS separately.

## Start local services

1. Install Node 26.14.0 and dependencies. Initialize the root `.env` from `.env.example` for a new checkout. Preserve any existing environment and database credentials. Configure the root, Workforce and Attendance owner passwords, the Workforce service key, `PUBLIC_APP_ORIGIN` and the reset-mail settings described in the README. Set a separate 48-character lowercase hex `ATTENDANCE_RUNTIME_PASSWORD`. Keep the local browser origin at `http://127.0.0.1:3000` with `NODE_ENV=development`. [Workforce configuration](../README.md#workforce-authentication-and-employee-management)
2. Start MySQL, wait for the healthy status, and copy its public CA. An existing Compose volume keeps its original credentials and CA.

```bash
docker compose up -d mysql
docker compose ps
mkdir -p secrets
docker compose cp mysql:/var/lib/mysql/ca.pem secrets/mysql-ca.pem
```

3. Inspect migration status. Apply the forward migrations on a new database or after checking its existing history. Workforce has two migrations. Attendance has the original eight domain tables and one foundation migration. Phase 5 adds no migration. Provision the role and TLS-required `attendance_runtime` login after migration. The provisioning script uses the default local Compose database names and leaves an existing login's password intact. [Database inspection and expected history](database.md)

```bash
npm run build
npm run migration:show -w apps/workforce-service
npm run migration:show -w apps/attendance-service
npm run migration:run -w apps/workforce-service
npm run migration:run -w apps/attendance-service
bash infrastructure/mysql/provision-attendance-runtime.sh
```

4. Generate local service certificates once into a new private directory. Copy the absolute paths printed by `realpath` into the corresponding keys in the root `.env`. Keep `ATTENDANCE_SERVICE_URL=https://127.0.0.1:3002`, including when updating an older environment.

```bash
bash infrastructure/tls/create-local-certs.sh secrets/attendance-mtls
realpath secrets/attendance-mtls/{ca.pem,attendance.pem,attendance.key,gateway.pem,gateway.key}
```

| Setting | File |
|---|---|
| `ATTENDANCE_TLS_CA` | `ca.pem` |
| `ATTENDANCE_TLS_CERT` | `attendance.pem` |
| `ATTENDANCE_TLS_KEY` | `attendance.key` |
| `GATEWAY_TLS_CERT` | `gateway.pem` |
| `GATEWAY_TLS_KEY` | `gateway.key` |

The local bundle places both identities on the developer's machine. In deployment, give each service only its own private key. Gateway needs the trust CA, its own leaf/key and its Workforce service key. Attendance needs the trust CA, its own leaf/key, the gateway's **public** pinned leaf and the writer login. The signing key stays with the issuer. Distribute matching trust and pin updates and restart services when rotating certificates. Reserve DB owner credentials for migration jobs. The Phase 3B **database** TLS configuration validates the CA and has a local hostname-verification exception. Production DB hostname verification remains outstanding. Gateway → Attendance enables hostname verification.

5. Start these commands in three separate terminals from the root. `GET /health` on the gateway checks both dependencies. Attendance's own listener requires mTLS even for health.

```bash
npm run dev:workforce
npm run dev:attendance
npm run dev:gateway
```

```bash
curl --fail http://127.0.0.1:3000/health
```

## Provision HR, an employee and a schedule

1. Use the existing first-admin command with a verified mailbox, an existing department ID and the correct local timezone. For an existing HR account, sign in with that account. The README includes the department setup, command, password-reset request and email confirmation steps. [First administrator](../README.md#configuration-and-first-hr-admin)
2. Use an API client with a cookie jar. Send `POST /api/auth/login` with the HR email/password, then `GET /api/auth/me`. Confirm `role=HR_ADMIN`. On every local write use `Origin: http://127.0.0.1:3000` and use `Content-Type: application/json` for the following setup calls.
3. Send `POST /api/employees` with `employeeNumber`, `fullName`, a verified `email`, the actual `departmentId` and `workTimezone` (for example `Asia/Jayapura`). Record the employee's returned ID. The employee completes the existing email setup flow and logs in with a separate cookie jar. Only the HR session can create employees. [Workforce API](../README.md#browser-api)
4. With the HR cookie, `POST /api/hr/attendance/policies` using the normal policy JSON in the contract. Save the returned ID, or find it using `GET /api/hr/attendance/policies`. To inspect an overnight occurrence, publish a separate policy with local times `22:00:00` and `06:00:00` and offset 1.
5. `POST /api/hr/attendance/employees/<employeeId>/assignments` with the chosen `policyVersionId` and an ISO `effectiveFrom` that includes the intended work date. Use `GET` on that same path to inspect it. For a change, publish another policy version, close the current assignment at an exclusive future date and start the replacement on that date.
6. With the employee cookie, `GET /api/attendance/current` shows the assigned date, bounds and CICO state. `GET /api/attendance/history` initially returns an empty page. For a normal-service check, send the intended binary photo to `POST /api/attendance/check-in?source=MANUAL&workDate=<local-date>` using `Content-Type: application/octet-stream`, the configured origin and a fresh `Idempotency-Key`. For an eligible occurrence, expect 503 until Phase 6. The disposable demonstration above supplies the successful check-in, checkout, retry and review examples without a production bypass.
7. HR can inspect `GET /api/hr/attendance`, `GET /api/hr/attendance/evidence/pending` and per-session and per-evidence detail. New local databases have empty monitoring pages until there are committed events. [All routes, headers, filters and response examples](attendance-api.md)

## Repository checks

```bash
npm run build
npm run lint
npm test --workspaces --if-present
npm run test:e2e -w apps/api-gateway
for app in api-gateway workforce-service attendance-service; do
  npm exec -w "apps/$app" -- tsc --noEmit -p tsconfig.json
done
npm run test:phase5 -w apps/attendance-service
```


## Verification record, December 6, 2026

All four workspaces built. The backend TypeScript checks, repository Oxlint, 11 service unit tests and gateway smoke test passed. The disposable runner passed 55 Phase 4B schema tests, the Attendance peer-guard smoke test, four Workforce integration tests and 15 Phase 5 tests. It verified migration up/down/up, CLI status, zero TypeORM schema diffs, allowed and denied writer operations, and cross-database access denials. The three compiled service entry points passed gateway health and session checks. The HTTP test hosts multiple Nest applications in one process, which emits a default DataSource registration warning. The compiled-service check runs them in separate processes.

A second disposable Compose run verified the setup guide from a fresh database, including both migration CLIs, the documented writer provisioning script, generated service certificates and health through the three compiled services using only the local environment file.

Both configured development database connections refused read-only inspection during implementation. Their applied migration histories remain unverified. Schema, fixture and grant changes for this verification ran only on the disposable instance.

### Preliminary performance

One local run used Node 26.14.0, npm 12.2.3, Nest core 12.6.3, TypeORM 1.1.4, mysql2 3.26.1, backend TypeScript 6.0.3, Vitest 4.1.12, Oxlint 1.96.0 and MySQL 8.4.13/InnoDB. The web workspace used TypeScript 7.0.2. The WSL2 host ran Linux 6.18.58.1-microsoft-standard-WSL2 on an Intel i7-9750H with 12 logical CPUs. The disposable Docker instance used tmpfs, a 64 MiB InnoDB buffer pool and disabled binary logging and Performance Schema.

The fixture began with 5,000 assigned employee references across 20 departments, one completed day, 10,000 event/photo pairs, 10,000 receipts and a 10% manual-photo share. The write burst exercised 240 of the employees on a second work date. The final fixture contained 5,240 sessions and 10,480 photos. Each workload used 12 concurrent callers and a pool of five TLS writer connections. Reads requested 50 rows and alternated the first and second pages.

| Attendance service operation | Calls | Errors | Operations/s | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|---:|---:|
| Check-in | 240 | 0 | 303.8 | 36.81 | 57.96 | 71.83 |
| Checkout | 240 | 0 | 553.6 | 21.15 | 26.98 | 29.91 |
| HR date/department page | 120 | 0 | 2,140.4 | 5.40 | 6.85 | 7.14 |
| Pending manual page | 120 | 0 | 2,930.0 | 3.84 | 5.16 | 5.69 |

EXPLAIN selected `ix_session_department_date` for the HR date range (250 estimated candidates), a filesort for ID ordering, and `uq_event_type` for both punches. The queue used `ix_photo_source` with an anti-join to reviews, limited the candidate page to 51 IDs, then used primary keys for the metadata joins. MySQL reported a temporary table and filesort on that bounded page. The runner prints the actual plan from each run.

These figures measure calls to the Attendance service methods with real SQL transactions and synthetic photo metadata. They exclude HTTP, Workforce lookups, real photos, cryptography, object storage, durable production I/O and a full retention window of data. Production capacity and end-to-end latency remain to be measured in Phases 6 and 8.
