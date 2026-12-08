# Database

Workforce and Attendance own separate MySQL 8.4 schemas and TypeORM migrations. Attendance stores Workforce employee and department IDs as references and resolves directory data through the services.

| Workforce table | Purpose |
| --- | --- |
| `departments`, `employees` | Department master data, unique employee numbers and emails, role, active state, password hash, and work timezone. |
| `sessions`, `password_resets` | Hashed tokens, expiry, and revocation or consumption. Password reset tokens expire after 30 minutes. |

| Attendance table | Purpose |
| --- | --- |
| `shift_policy_versions`, `shift_assignments` | Versioned local working hours, lateness grace, and dated assignments per employee. |
| `shift_assignment_timezones` | Effective-dated WFH timezone periods that reference a shift assignment. Attendance stores the effective timezone and UTC shift bounds in the session at check-in. |
| `attendance_sessions` | One row per employee and work date, with the assigned zone, planned UTC times, grace, and historical department. |
| `attendance_events` | At most one check-in and one checkout per session. MySQL supplies the UTC timestamp to microsecond precision. Optional location is stored with the event. |
| `photo_evidence`, `evidence_reviews`, `evidence_audit` | Private object metadata, at most one final review per photo, and access and review events. |
| `attendance_receipts` | Request fingerprint and original result, scoped by actor, operation, and request key. |

Foreign keys stay within each schema. Attendance uses unique keys for session/day and session/punch type, and indexes for date, department, and expiry lookups. Employee-scoped MySQL locks serialize punches and schedule changes. The event, location, photo metadata, and receipt commit in one transaction.

## Apply migrations

Follow the [local setup](local-demo.md) for the database and CA. Each service uses the copied CA to verify MySQL. Native development accepts the CA of the loopback MySQL instance. Compose and production require a DNS hostname matching the server certificate. Set `MYSQL_VERIFY_IDENTITY=true` to require it in another environment. TypeORM schema synchronization is disabled.

On an existing installation, back up the database and pause Attendance writes before upgrading. Run the forward migrations, then reapply the Attendance writer grants so the runtime role can insert the location fields. Use the existing runtime password for the grant script.

```bash
npm run build
npm run migration:run -w apps/workforce-service
npm run migration:run -w apps/attendance-service
bash infrastructure/mysql/provision-attendance-runtime.sh
npm run migration:show -w apps/workforce-service
npm run migration:show -w apps/attendance-service
```

Expect two applied migrations per schema. To check for drift, run the command below and repeat it for Workforce. If MySQL DDL fails halfway through, inspect the schema and migration history before retrying.

The WFH timezone update adds Attendance migration `1796428804000`, bringing the current totals to three Attendance migrations and two Workforce migrations. This migration creates the timezone-period table and leaves existing assignments, sessions, and evidence intact. Apply it before reapplying the updated `attendance_writer` grants. The runtime can set and shorten timezone periods, and can cancel an eligible period. The existing restrictions on edits to attendance sessions and events still apply.

```bash
npm exec -w apps/attendance-service -- typeorm schema:log -d dist/database/data-source.js
```

In the full stack, each migration runs with its own schema owner. Workforce uses a separate DML login for HTTP traffic. The Attendance CLI uses the schema account. The application uses `attendance_runtime`, with column-level permissions that reserve punch timestamps for MySQL and prevent edits or deletions to recorded facts. The [maintenance login](evidence.md#retention) handles expiry separately. Use `npm run test:schema -w apps/attendance-service` to exercise migration rollback and reapply on disposable data.
