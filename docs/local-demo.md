# Native development on Linux or WSL2

For the single-origin HTTPS installation, follow the [container guide](deployment.md). This guide runs the applications directly on the host.

Run these commands from the repo root on Linux or WSL2 with Node 26.14.0, npm, Bash, OpenSSL, and Docker with Compose. In WSL2, keep the checkout on the Linux filesystem.

## 1. Configure the app

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci
umask 077
test -f .env || cp .env.example .env
chmod 600 .env
mkdir -p -m 700 secrets
```

On a fresh setup, run `openssl rand -hex 24` separately for each of `MYSQL_ROOT_PASSWORD`, `WORKFORCE_DB_PASSWORD`, `ATTENDANCE_DB_PASSWORD`, and `ATTENDANCE_RUNTIME_PASSWORD`. Use the output of this command for `WORKFORCE_SERVICE_KEY`.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

For password setup and reset, set `RESEND_API_KEY` and `RESET_EMAIL_FROM` to your Resend key and verified sender. Disable click tracking for reset emails. To try both workspaces without a mail account, run the [disposable browser suite](../README.md#run-the-checks). It captures test mail locally.

Keep existing `.env` values and keys when reopening a working setup. MySQL initializes passwords only when it creates its data directory. Both geocoders are optional. [Location settings](attendance-location.md)

## 2. Start MySQL and set up keys

```bash
docker compose up -d mysql
docker compose ps
```

Wait until MySQL is healthy, then copy its CA. Generate the service certs and photo keys once per setup.

```bash
docker compose cp mysql:/var/lib/mysql/ca.pem secrets/mysql-ca.pem
bash infrastructure/tls/create-local-certs.sh secrets/attendance-mtls
npm run evidence:keygen -w apps/attendance-service -- "$PWD/secrets/evidence-keys" local-01
mkdir -p -m 700 secrets/evidence-storage
```

Enter the following settings in `.env`. Use literal absolute paths for the file and directory values.

| Setting | Path relative to the repo |
| --- | --- |
| `ATTENDANCE_TLS_CA` | `secrets/attendance-mtls/ca.pem` |
| `ATTENDANCE_TLS_CERT` | `secrets/attendance-mtls/attendance.pem` |
| `ATTENDANCE_TLS_KEY` | `secrets/attendance-mtls/attendance.key` |
| `GATEWAY_TLS_CERT` | `secrets/attendance-mtls/gateway.pem` |
| `GATEWAY_TLS_KEY` | `secrets/attendance-mtls/gateway.key` |
| `EVIDENCE_KEY_MANIFEST` | `secrets/evidence-keys/keys.json` |
| `EVIDENCE_STORAGE_DIR` | `secrets/evidence-storage` |
| `EVIDENCE_MODEL_FILE` | `apps/attendance-service/models/ultraface-rfb-320.onnx` |

Set `EVIDENCE_ACTIVE_KEY_ID=local-01`, or use the ID from your key generation command. Keep the photo keys with your other private service secrets.

## 3. Migrate and provision the first admin

```bash
npm run build
npm run migration:run -w apps/workforce-service
npm run migration:run -w apps/attendance-service
bash infrastructure/mysql/provision-attendance-runtime.sh
```

For an existing database, see the [upgrade notes](database.md#apply-migrations). On a fresh database, open a MySQL prompt and enter the root password.

```bash
docker compose exec mysql mysql --user=root -p workforce_db
```

```sql
INSERT INTO departments (code, name) VALUES ('HR', 'Human Resources');
SELECT id, code, name FROM departments;
```

Exit the MySQL prompt. Substitute a reachable mailbox and the department ID from the query. The command is for the first HR account only. Its owner sets a password by email.

```bash
npm run admin:provision -w apps/workforce-service -- \
  --employee-number HR-0001 --full-name "Initial HR Admin" \
  --email hr.admin@example.com --department 1 --timezone Asia/Jakarta
```

## 4. Start the apps and try a shift

Run each line in its own terminal from the repo root.

```bash
npm run dev:workforce
npm run dev:attendance
npm run dev:gateway
npm run dev:web
```

Check `curl --fail http://127.0.0.1:3000/health`. Open [http://127.0.0.1:5173](http://127.0.0.1:5173). That address must match `PUBLIC_APP_ORIGIN` exactly for sign-in and other writes. Loopback works for browser camera and location permissions. Use HTTPS for a non-loopback device.

1. Use the sign-in page's password setup link for the HR mailbox. Follow the email link and sign in.
2. In **Employee directory**, create an employee and send a password setup email. On that employee's page, publish or select a shift policy and assign it from today's local date. Pick a shift whose planned end is still ahead. Assignment end dates are exclusive.
3. In a second browser profile or private window, set the employee's password and sign in. Open **My attendance**, take a clear photo or upload a JPEG/PNG up to 5 MiB, and clock in. Open the session in **My history** to clock out with another photo. A lost response can be retried from the same pending submission for up to 24 hours.
4. Back in HR, use **Attendance monitoring** to filter for the employee and open the session. View the protected photo. If you used a manual upload, try approving or rejecting it with a reason.

If sign-in writes return 403, check the exact browser origin. For database startup errors, check the MySQL CA, credentials, migrations, and runtime grants. For missing reset mail, check the verified sender and provider credentials. Stop the apps with Ctrl+C and run `docker compose down` to stop MySQL while keeping its volume.

## Try a WFH timezone change

1. In HR, open an employee with an active schedule. For a standard WFH day, publish and assign the 08:00–17:00 policy and set the grace minutes your organization uses.
2. Open **Work timezones** on that assignment. For a temporary move from Jakarta to Makassar, choose **WITA**, the first work date at the new location, and the first date on which the base timezone should apply again. For a one-day move, use the following day as the exclusive end. HR can set today’s timezone before the employee records check-in, provided the work date has not already passed in either zone.
3. Refresh **My attendance** as the employee. Verify that the shift shows 08:00–17:00 WITA. Check in before the scheduled end, then check out from the same session. With a five-minute grace period, check-in after 08:05 WITA is marked late. An overnight policy keeps the start date and timezone after midnight.
4. To correct an unused period, choose **End or cancel period**. Enter the first date that should use the base timezone. To cancel the whole period, enter its first date. A date with recorded attendance is protected from changes to its timezone.
