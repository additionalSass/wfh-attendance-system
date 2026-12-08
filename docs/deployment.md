# Running and operating the HTTPS stack

The first deployment target is a single Linux Docker host with persistent local storage, one gateway, one Workforce process and one Attendance process. Browser traffic terminates at Caddy. MySQL and the application services have no published ports. A Docker-authorized host administrator can access the database, process environments, photo files and key material. Treat that account as a production administrator. Both `docker inspect` and expanded Compose configuration can disclose credentials. Keep their output out of tickets and build logs.

## Fresh installation

Use the commands in the README. The wrapper creates a private directory at `secrets/stack`, a unique Compose project name, independent passwords, TLS certificates and an evidence key. It refuses to overwrite an installation. To choose another location, export an absolute `WFH_STACK_DIR` before every stack command. For a custom location choose a private directory outside the source and web trees. Keep it on a Linux filesystem that supports file modes, hard links and fsync. If running two stacks on one host, give each a distinct edge subnet and pair of ports.

`stack up` builds four images, stops any running application containers, waits for a TLS MySQL query, runs both sets of migrations and applies the runtime grants. It then starts the applications and waits until Caddy can reach both databases through the gateway. A second setup for the same installation must wait until the first finishes. Normal restarts reuse the same data and keys.

The WFH timezone release adds one Attendance migration and a writer grant for `shift_assignment_timezones`. Upgrade the gateway, Attendance service, and web app together with `stack up` or the matching release bundle. The same command handles fresh installations and existing databases. A native installation must run the Attendance migration and writer-grant script before restarting Attendance. See the [migration instructions](database.md#apply-migrations).

Edit the installation's `stack.env` to change the ports, hostname, credentials or image names. The wrapper takes those settings from the selected directory even if your terminal already has native development settings or another Compose project name. Keep the generated `STACK_PROJECT` value. Docker uses it to identify this installation's database and Caddy volumes.

## Deploy images built on another machine

Use the same checkout revision on both hosts. It contains the matching Compose file, database setup scripts and grant definitions. Set the following four entries in each installation's `stack.env`. Substitute your repository and a release tag that identifies one build.

```dotenv
WORKFORCE_IMAGE=registry.example.com/wfh/workforce:release-1
ATTENDANCE_IMAGE=registry.example.com/wfh/attendance:release-1
GATEWAY_IMAGE=registry.example.com/wfh/gateway:release-1
WEB_IMAGE=registry.example.com/wfh/web:release-1
```

On the build host, run `infrastructure/stack/stack compose build workforce attendance gateway web`. After verifying those images, publish the four tags to your registry or transfer them with `docker image save` and `docker image load`. Build for the target host's CPU architecture. Each host gets its own passwords, service certificates and evidence keys through `stack init`.

On the target host, pull the images, then start the release. If you loaded the four application images from an archive, only MySQL needs a separate pull. You can pin the four application references by registry digest on the target.

```bash
infrastructure/stack/stack compose pull mysql workforce attendance gateway web
infrastructure/stack/stack up --no-build
```

This command checks that the release images are present before taking the application offline. Migrations and retention use the same service images as the release. Reserve a maintenance window for either form of `stack up`. Pause scheduled retention during the upgrade. A failed migration leaves the application stopped so you can inspect the schema. For a routine restart on the same release, use `stack compose stop` and `stack compose start --wait`.

For a local browser, export Caddy's public root as shown in the README. Inspect its SHA-256 fingerprint with `openssl x509 -in secrets/stack/browser-root.crt -noout -fingerprint -sha256` and import that certificate into the trust store of the browser that will use the demo. A Windows browser uses the Windows user's certificate store or its own browser store. Remove that trust when you retire the installation. If the browser cannot resolve `wfh.localhost`, add a local hosts entry for `127.0.0.1 wfh.localhost` on the machine running the browser. Camera and geolocation still need the user's permission.

## First HR account

On a fresh installation reserved for real accounts, put a verified sender address and its Resend API key into `RESET_EMAIL_FROM` and `RESEND_API_KEY` in `stack.env`. Restrict this file to the operator. Disable click tracking for password mail. The service puts a single-use token in the URL fragment. The browser loads the reset screen at the configured public origin.

```bash
infrastructure/stack/stack compose up -d --wait workforce
infrastructure/stack/stack compose exec mysql mysql -uroot -p workforce_db
```

At the MySQL prompt, use the root password from the private stack configuration and create your department.

```sql
INSERT INTO departments (code, name) VALUES ('HR', 'Human Resources');
SELECT id, code FROM departments;
```

Exit MySQL. Substitute the returned ID and an address you control, then request a password setup email on the sign-in screen.

```bash
infrastructure/stack/stack compose exec workforce node dist/commands/provision-first-admin.js \
  --employee-number HR-0001 --full-name "Initial HR Admin" \
  --email hr@example.com --department 1 --timezone Asia/Jakarta
```

Subsequent accounts are created by HR through **Employee directory**. For an offline demonstration, use the local fixture in the README. It uses the same login endpoint, generates a new random password and exercises the HR and employee roles. Run it on a separate stack from employee data. The disposable Chromium suite tests setup/reset delivery with a local mailbox.

## Public HTTPS and network boundaries

Set these in the installation's `stack.env` before starting the public stack. The host value is a DNS name without a scheme or a trailing slash.

```dotenv
SITE_HOST=attendance.example.com
HTTPS_PORT=443
HTTP_PORT=80
BIND_IP=0.0.0.0
```

Point DNS at the host. Only publish an AAAA record if IPv6 works end to end. Allow inbound TCP 80 and 443 to Caddy, restrict administrative access, and allow outbound DNS, certificate issuance and the configured email provider. Caddy selects its local issuer for the demo hostname and obtains and renews public certificates for an eligible public hostname. Keep its data volume. The stack derives the gateway and reset-link origins from the same host and port. Caddy serves the React entry point for deep links. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

Caddy and the gateway share a dedicated bridge. Caddy forwards HTTP on that single-host hop and constructs the forwarding headers. Express trusts the edge subnet, which contains only those two containers. Choose an unused `EDGE_SUBNET` before creating the network. Keep unrelated containers off the edge bridge. Introducing a CDN, load balancer or second Docker host changes this trust boundary and requires explicit proxy trust, firewall rules and encrypted cross-host transport.

The gateway uses a service credential over server-authenticated TLS for Workforce and TLS 1.3 with a pinned client certificate for Attendance. The database network is internal. MySQL requires encrypted network connections, and both production clients check its CA and the DNS name `mysql`. Each runtime gets its own schema privileges. Only the migration jobs use the schema-owner accounts. Only Attendance receives the evidence decryption keys. The optional geocoder settings are listed in the location guide. Workforce needs outbound access for mail.

New installations create a local MySQL root account. Run database administration through `stack compose exec mysql mysql -uroot -p`. Older volumes may also contain a network login named `'root'@'%'`. MySQL reads its initialization settings only when creating a volume. On an older installation, confirm the local account works with `SELECT CURRENT_USER();`, check whether any external administration depends on the network login, and lock it with `ALTER USER 'root'@'%' ACCOUNT LOCK;` once those clients have moved.

HTTPS cookies carry the `__Host-` prefix, Secure, HttpOnly, Path=/ and SameSite=Strict. The gateway validates the exact Origin on browser writes. Caddy limits request bodies to 5 MiB and bounds header, body and write times. The apps enforce smaller JSON limits, upload concurrency limits and per-process authentication quotas. The proxy disables API caching and sets a restrictive content policy that permits Ant Design's runtime styles and local photo previews. Auth limits reset on process restart. Revisit quotas and shared state before scaling out.

## Operations and recovery

```bash
infrastructure/stack/stack compose ps
infrastructure/stack/stack compose run --rm --no-deps retention --batch=100
infrastructure/stack/stack compose stop
infrastructure/stack/stack compose up -d --wait
```

Retention defaults to a dry run. Once you have reviewed the counts and taken a backup, schedule the same command with `--apply --batch=100` from the checkout using a host timer. Set `WFH_STACK_DIR` in the timer if needed. Check the exit status and process enough batches to stay ahead of expiry. Access stops at expiry even if a maintenance run is late.

### Back up a shift and its photos

Stop the retention timer and let any active batch finish. Run the following in Bash during a maintenance window. Set `BACKUP_PARENT` to an existing private directory on encrypted storage with room for both schemas and all retained photos. The applications stay offline if either copy fails. Investigate the error before resuming service.

```bash
set -euo pipefail
umask 077
backup=$(mktemp -d "${BACKUP_PARENT:?Set the encrypted backup directory}/wfh-XXXXXXXX")
stack=infrastructure/stack/stack
install_dir=${WFH_STACK_DIR:-"$PWD/secrets/stack"}
"$stack" compose stop web gateway workforce attendance
"$stack" compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --single-transaction --hex-blob --no-tablespaces --set-gtid-purged=OFF --databases workforce_db attendance_db' > "$backup/databases.sql"
tar -C "$install_dir" -czf "$backup/evidence.tar.gz" keys evidence
"$stack" compose start --wait
```

Record the release, backup time and `EVIDENCE_ACTIVE_KEY_ID` with the backup. Protect the configuration, service certificates and Caddy data separately for recovery of the original host. The evidence archive contains private decryption keys. Encrypt the backup before moving it off the host and restrict who can open it. Resume the retention timer once service is healthy.

### Restore into a fresh installation

Use the matching checkout on an isolated host. Set `WFH_STACK_DIR` to a new absolute directory, run `infrastructure/stack/stack init`, and set the backed-up active key ID in the new `stack.env`. For a rehearsal on the same host, also select unused ports and an unused edge subnet. Keep the newly generated database passwords and project name. Supply the verified release image references if using prebuilt images.

Set `backup` to the directory holding the decrypted backup. The check below stops the import if either destination schema already has tables.

```bash
set -euo pipefail
stack=infrastructure/stack/stack
"$stack" compose up -d --wait mysql
tables=$("$stack" compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -N' <<'SQL'
SELECT COUNT(*) FROM information_schema.tables WHERE table_schema IN ('workforce_db','attendance_db');
SQL
)
[[ $tables == 0 ]] || { echo 'Restore requires two empty schemas.' >&2; exit 1; }
mv "$WFH_STACK_DIR/keys" "$WFH_STACK_DIR/unused-initial-keys"
tar --no-same-owner -C "$WFH_STACK_DIR" -xzf "$backup/evidence.tar.gz"
"$stack" compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot' < "$backup/databases.sql"
"$stack" up --no-build
```

Use `"$stack" up` for a source build. Keep the recovered site isolated while you sign in as HR, find a known shift, and open a photo taken before the backup. A fresh local installation has its own browser CA. Trust its exported root for the rehearsal.

The full stack pins base images by digest and GitHub Actions by commit. Refresh these pins alongside the Node version and lockfile during dependency maintenance, then run verification again. MySQL DDL can commit partway through a migration. On failure inspect the migration history and schema before retrying. Roll back incompatible schema changes by restoring the coordinated backup into a separate installation. Keep the old installation until recovery has been checked.

Generated internal service and MySQL leaf certificates last 90 days. Monitor expiry, issue replacements before the deadline, and coordinate gateway client rotation with Attendance's pin. Individual certificate mounts can keep the old file after an atomic replacement on the host. Recreate the affected containers with `infrastructure/stack/stack compose up -d --force-recreate --wait` from the repository root. The local CA lasts one year. On a managed deployment use the organization's CA, keep signing keys offline and mount only the corresponding leaves and trust anchors. Regenerating the whole secrets directory also changes database credentials and evidence keys. Rotate those independently. Changing an existing MySQL password requires an operator change in MySQL as well as the matching service configuration.

On an 8 GB development machine, use one image worker (the stack default), build serially and run the disposable suite separately. WSL2 and the browser share the machine with Windows. If memory is tight, use the native guide with compiled services instead of four watch processes. On a host with more than 16 GB available, try `EVIDENCE_WORKERS=2` and repeat the workload on that host before changing pool sizes or assuming higher capacity.

## Estimated cost and release

An existing Linux host or WSL2 machine needs no new hosting subscription or paid domain for the local demonstration. For a small internet demo, an available Oracle Always Free Ampere instance is a possible USD 0/month compute target within its allowances. Check home-region capacity, account eligibility, architecture support, boot volume, backups, traffic and charges in the tenancy. Idle capacity can be reclaimed. ARM execution has not been verified for this project. An existing hostname, ACME and a suitable sender allowance can keep a demo under USD 4/month. A guaranteed public service for 5,000 employees has no validated price at that budget. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

At 5,000 employees and two photos daily, 30 days means 300,000 encrypted objects. At the recorded fixture size of 68,257 bytes that alone uses about 20.5 GB before the database and backups. Real image sizes and submission peaks matter more than the headcount for host sizing. [Photo benchmark](phase6-measurements.json)

GitHub Actions runs the application checks and a complete Compose HTTPS installation on pushes and pull requests. The container job exports the four tested application images, installs the resulting bundle, and checks its HTTPS origin again. The bundle includes matching Compose, migration and grant entry points. It excludes the test installation's accounts, passwords, certificates, encryption keys and photo files.

The manually dispatched **Prepare a release** workflow runs from the default branch, repeats verification and attaches the Linux x86-64 image bundle and SHA-256 checksum to a draft release. The `release` environment gates creation of that draft. Only the draft job receives repository write permission. Configure environment reviewers and branch restrictions in GitHub before relying on those controls. Artifact handling uses the pinned official upload action.

For a manual deployment, download both release assets to a private directory on the target, use `install-release` from the same revision, and set the two absolute paths below. Initialize the installation with `stack init` first, then configure its public hostname and mail settings. The target needs Linux x86-64, Bash, GNU coreutils, OpenSSL, flock, Docker with Compose, and access to the pinned MySQL and Node base images. The target runs the application images already checked by CI.

```bash
export WFH_STACK_DIR="$HOME/wfh-attendance/installation"
export WFH_RELEASES_DIR="$HOME/wfh-attendance/releases"
infrastructure/stack/install-release /absolute/path/to/wfh-stack-REVISION-linux-amd64.tar.gz
```

Replace `REVISION` with the full commit ID in the downloaded filename. The adjacent `.sha256` file must be present. Installation verifies its checksum before loading images, serializes concurrent installs, keeps matching runtime files under the revision directory, applies migrations and waits for the complete stack. It refuses a different bundle for a revision already installed. Repeat installation of the same bundle is supported. Run future operations through that revision's `infrastructure/stack/stack` command with the same `WFH_STACK_DIR`.

For deployment from GitHub, configure the `production` environment with `DEPLOY_TARGET` as `user@hostname`, `DEPLOY_KNOWN_HOSTS` containing an independently verified SSH host-key entry, `PUBLIC_ORIGIN` as the public HTTPS origin, and the `DEPLOY_SSH_KEY` secret for that Docker-enabled user. The workflow uses the standard SSH port and the target paths `$HOME/wfh-attendance/installation` and `$HOME/wfh-attendance/releases`. Initialize and configure that installation before the first run. Review the maintenance window and coordinated backup before selecting the workflow's `deploy` input. The production job uses strict SSH host-key checking, installs the tested bundle and reads the public HTTPS smoke endpoints. Configure required production reviewers and approved branches. A migration failure requires inspection of the stopped application's schema before retrying.

The separate **Check deployed origin** workflow uses the same `PUBLIC_ORIGIN` and production environment for a later read-only check. Local verification covers bundle creation, checksum rejection, installation and HTTPS behavior. GitHub-hosted execution, SSH access to a public server and real mailbox delivery require the operator's configured environment. Keep hosting and deployment credentials in that environment.
