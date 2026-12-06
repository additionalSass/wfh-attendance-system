# Database design and migrations

The Workforce service owns `workforce_db`. The Attendance service owns `attendance_db`. Each service uses its own MySQL account and migration history. Attendance records use the Workforce employee and department IDs as external references. Only the Workforce schema declares foreign keys to Workforce tables.

| Workforce table | Design |
| --- | --- |
| `departments` | An unsigned integer ID identifies each department. The department code is unique. |
| `employees` | The employee number is text so it can preserve leading zeros. Employee numbers and email addresses are unique. The required, indexed department foreign key restricts department deletion. MySQL enums limit roles to `EMPLOYEE` and `HR_ADMIN` and work timezones to `Asia/Jakarta`, `Asia/Makassar`, and `Asia/Jayapura`. New employees default to active with the `EMPLOYEE` role. |
| `sessions` | The indexed employee foreign key cascades on employee deletion. The unique `BINARY(32)` column stores a SHA-256 digest of a random session credential. Expiration is indexed for cleanup, and revocation is nullable. |
| `password_resets` | One reset credential per employee. The unique `BINARY(32)` column stores its SHA-256 digest. Credentials expire after 30 minutes and are consumed transactionally. |

Department codes, employee numbers, and email addresses compare case-insensitively and distinguish accents. TypeORM excludes credential columns from default queries. Workforce responses use an explicit public employee projection. MySQL manages the audit timestamps with millisecond precision. Compose sets MySQL's default session time zone to `+00:00`, and the MySQL driver reads and writes `DATETIME(3)` values in UTC. On other deployments, keep MySQL sessions in UTC for database-generated timestamps and keep strict SQL mode enabled for enum validation. [MySQL SQL modes](https://dev.mysql.com/doc/refman/8.4/en/sql-mode.html)

## Apply migrations

From the repository root, follow the [local setup](../README.md#configure-environment-variables) to configure `.env`, start MySQL, and copy its CA certificate. A fresh Compose volume provisions both service databases and their accounts. With an existing volume, use its existing credentials and current CA certificate. Attendance defaults to `secrets/mysql-ca.pem`. Set `ATTENDANCE_DB_CA_FILE` or `WORKFORCE_DB_CA_FILE` to an absolute path for a separate trusted CA, as the disposable runner does.

```bash
npm run build -w apps/workforce-service
npm run migration:run -w apps/workforce-service
npm run migration:show -w apps/workforce-service
```

The Workforce status output should mark `InitialWorkforceSchema1796428800000` and `AddPasswordResets1796428801000` with `[X]`. Re-running the migration should report `No migrations are pending`. To compare the migrated schema with the entities without writing changes, run:

```bash
npm exec -w apps/workforce-service -- typeorm schema:log -d dist/database/data-source.js
```

```bash
npm run build -w apps/attendance-service
npm run migration:show -w apps/attendance-service
npm run migration:run -w apps/attendance-service
npm run migration:show -w apps/attendance-service
npm exec -w apps/attendance-service -- typeorm schema:log -d dist/database/data-source.js
```

TypeORM status may create its migration history table on a fresh database. For a strictly read-only inventory use MySQL’s `SHOW TABLES` first. Before applying, compare status with the tables present using the independent MySQL commands below. Investigate any unexpected domain tables or partial DDL before proceeding. After applying, expect `[X] AttendanceFoundation1796428802000` and eight domain tables alongside `migrations`. A second forward run has no pending migrations. The read-only `schema:log` should propose no changes. MySQL CHECK constraints are defined by the migration and exercised by the disposable suite. The TypeORM CLI runs compiled ESM with migration credentials. Attendance uses a separate login for application traffic and the same local TLS policy. Run migrations explicitly before starting the services against a new database. Schema synchronization is disabled. [TypeORM migration commands](https://typeorm.io/docs/migrations/executing/)

MySQL implicitly commits DDL. Run one migrator per database and inspect the schema and migration history if a run fails mid-migration. Reverting the password reset migration drops outstanding reset credentials. Reverting the initial Workforce migration drops its three domain tables and their data. [MySQL implicit commits](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html)

## Verify using MySQL

We can and will use `-p` to enter each service account password at the prompt. The MySQL CLI verifies the server's CA and shows the TLS version and cipher for each connection. The local Compose certificate setup uses CA verification. Hostname verification requires a certificate that matches the database hostname.

```bash
docker compose exec mysql mysql --protocol=TCP --host=127.0.0.1 \
  --ssl-mode=VERIFY_CA --ssl-ca=/var/lib/mysql/ca.pem \
  --user=workforce_app -p workforce_db \
  --execute="SELECT DATABASE(), @@session.time_zone; SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_version', 'Ssl_cipher'); SELECT name FROM migrations; SHOW CREATE TABLE departments; SHOW CREATE TABLE employees; SHOW CREATE TABLE sessions; SHOW CREATE TABLE password_resets;"

docker compose exec mysql mysql --protocol=TCP --host=127.0.0.1 \
  --ssl-mode=VERIFY_CA --ssl-ca=/var/lib/mysql/ca.pem \
  --user=attendance_app -p attendance_db \
  --execute="SELECT DATABASE(), @@session.time_zone; SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_version', 'Ssl_cipher'); SHOW TABLES; SELECT name FROM migrations; SHOW CREATE TABLE attendance_sessions; SHOW CREATE TABLE attendance_events; SHOW CREATE TABLE photo_evidence; SHOW CREATE TABLE evidence_reviews;"
```

Expect `+00:00` and nonempty TLS version and cipher fields on both connections. The Workforce definitions show the keys and constraints. The Attendance query confirms its independent migration history.

If this is a fresh, uninitialized Attendance database, start with `SHOW TABLES` alone. The detailed queries above require the tables to exist.

### Attendance runtime grants

After migrating the default Compose database, set a separate 48-hex-character `ATTENDANCE_RUNTIME_PASSWORD` in the root `.env`. Run from the repository root:

```bash
bash infrastructure/mysql/provision-attendance-runtime.sh
```

The operator script applies the Phase 4B grants, creates a TLS-required `attendance_runtime` login and assigns `attendance_writer` as its default role. An existing login retains its password. The application checks the active role, UTC database configuration and direct grants at startup. It uses the runtime password exclusively. Reserve `ATTENDANCE_DB_USER` and `ATTENDANCE_DB_PASSWORD` for the migration CLI. No grants or migrations were added for Phase 5. [Writer role SQL](../infrastructure/mysql/attendance-writer.sql)

### Disposable-only rollback verification

```bash
npm run test:schema -w apps/attendance-service
```

This is the rollback check. It applies the migration, checks a second application is a no-op, calls TypeORM's `undoLastMigration()`, verifies only the empty migration history remains, and reapplies. The runner also checks the compiled CLI and compares the entities with the migrated schema. The test requires the newly created server UUID, test schema/account, TLS, MySQL 8.4 and an empty schema before running DDL. The migration's `down` drops all eight tables in reverse dependency order. Never use it on a working Attendance database. Individual DDL statements can commit even if a subsequent statement fails. See the [Attendance design and verification record](attendance-schema.md).
