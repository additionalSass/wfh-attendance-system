# Full-Stack WFH Attendance System

A full-stack, microservices-based application developed as part of the Software Engineering's practical Technical Assessment for Dexa Group Indonesia in December 2026.

## Overview

This project aims to provide a work-from-home attendance platform for employees and a monitoring system for HR administrators.

The application is designed to support Indonesian working environments, multiple time zones, configurable work schedules, photographic attendance evidence, and role-based access control.

Phase 6 implements real JPEG/PNG evidence submission, local face-presence detection, private encrypted storage, native ML-KEM-768/HKDF-SHA-384/AES-256-GCM protection, audited HR retrieval and bounded retention/reconciliation. Phase 5 attendance timing, immutable reviews, 24-hour replay and pinned mTLS remain in place. No employee/HR React screens yet. [Start and verify Phase 6](docs/phase6-verification.md) · [Security and lifecycle design](docs/phase6-evidence.md) · [Attendance API](docs/attendance-api.md)

## Fundamental Project Objectives

- Implement a maintainable microservices architecture using NestJS.
- Provide employee authentication and role-based access control.
- Support employee check-in and check-out with photographic evidence.
- Provide intuitive employee management and attendance monitoring interfaces for HR administrators.
- Support WIB, WITA, WIT, and overnight work shifts.
- Demonstrate secure coding practices, automated testing, and CI/CD.

## Technology Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 26.14.0 |
| Backend | NestJS 12 |
| Frontend | React, Vite |
| Language | TypeScript, ESM |
| Database | MySQL 8.4 LTS / InnoDB |
| ORM | TypeORM |
| Database Driver | mysql2 |
| Package Management | npm Workspaces |
| Testing | Vitest |
| Infrastructure | Docker, Docker Compose |
| Planned API Documentation | OpenAPI |
| Planned CI/CD | GitHub Actions |

## System Architecture

The system is organized as a monorepo containing three runnable NestJS applications and one React frontend application.

| Application | Responsibility | Default Development Port |
|---|---|---:|
| API Gateway | Client-facing API and inter-service communication | 3000 |
| Workforce Service | Authentication, authorization, and employee management | 3001 |
| Attendance Service | Attendance processing, shift policies, and photographic evidence | 3002 |
| Web | Employee and HR administrator interfaces | 5173 |

The Workforce and Attendance services own separate MySQL databases and use independent database credentials. The API Gateway does not directly access either database.

## Fundamental Project Structure

```text
.
├── apps/
│   ├── api-gateway/
│   ├── attendance-service/
│   ├── workforce-service/
│   └── web/
├── infrastructure/
│   └── mysql/
├── docs/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── .nvmrc
├── package.json
├── package-lock.json
└── README.md
```

## Local Development

### Prerequisites

- Node.js 26.14.0
- npm
- Git
- Docker Engine or Docker Desktop
- Docker Compose

Local software development is performed using WSL2 and Visual Studio Code.

### Install Dependencies

```bash
npm ci
```

### Configure Environment Variables

```bash
cp -n .env.example .env
```

Configure the required local database credentials in `.env`. The database initialization script expects application database passwords consisting of 48 lowercase hexadecimal characters.

You may generate a separate password for each database account using:

```bash
openssl rand -hex 24
```

Never commit actual credentials to version control.

### Start MySQL

```bash
docker compose up -d mysql
docker compose ps
```

Wait until the database is initialized and healthy.

### Configure Database TLS

Retrieve the MySQL CA certificate from the running container:

```bash
mkdir -p secrets
docker compose cp mysql:/var/lib/mysql/ca.pem ./secrets/mysql-ca.pem
```

Both domain services use TLS for database connections with certificate authority validation enabled. Hostname verification is disabled in the current local development configuration. Production deployment requires a trusted certificate matching the database hostname and enabled identity verification. Database credentials and locally generated certificate files are excluded from version control.

### Apply Database Migrations

Follow the [database setup and verification commands](docs/database.md) to initialize each service schema and verify MySQL TLS. For sign-in and employee management, configure the Workforce service key and email sender in [Workforce authentication and employee management](#workforce-authentication-and-employee-management).

### Configure Attendance runtime access

After migration, provision the dedicated `attendance_runtime` login and configure the service CA, gateway client certificate and Attendance server certificate. Existing local environments need the new runtime password, certificate paths and an HTTPS Attendance service URL. [Local setup steps](docs/phase5-verification.md#start-local-services)

### Configure real photo evidence

Before starting Attendance, [generate the explicit ML-KEM key, configure absolute private storage/model paths and build the child worker](docs/phase6-verification.md#start-a-persistent-local-demonstration). Missing keys or an invalid model stop startup. The normal service now accepts validated real photographs; there is no production synthetic-evidence bypass. [Key rotation and retention operations](docs/phase6-evidence.md).

### Start Applications

Run each application in a separate terminal from the repository root.

```bash
npm run dev:gateway
npm run dev:workforce
npm run dev:attendance
npm run dev:web
```

Verify inter-service communication:

```bash
curl -i http://127.0.0.1:3000/health
```

### Build

```bash
npm run build
```

### Stop Infrastructure

```bash
docker compose down
```

The MySQL persistent volume is preserved unless explicitly removed.

## Security Design

The application follows a security-caring development approach, including:

- Independent database ownership and credentials.
- TLS-protected database connections.
- Environment-based secret management.
- Controlled database schema changes through migrations.
- Session-based authentication and server-side role-based authorization.
- Application-layer post-quantum protection of stored photographs using native ML-KEM-768, HKDF-SHA-384 and AES-256-GCM.

Photographic evidence is intended to support attendance recording rather than provide definitive proof of physical location, identity, or actual working hours.

## Workforce authentication and employee management

### Who can do what?

Anyone can request a password reset or submit an emailed reset token. Once signed in, both roles can use `GET /api/auth/me` to see their own profile and `POST /api/auth/logout` to end their session. Only an `HR_ADMIN` can access the employee directory, employee management routes, and department list. Workforce checks the account’s current role on every protected request. A missing or expired session gets `401`. An `EMPLOYEE` with a valid session gets `403` on HR routes.

### Configuration and first HR admin

For local development, use these settings in the root `.env`. If you change the gateway port, update the origin to match.

```dotenv
NODE_ENV=development
PUBLIC_APP_ORIGIN=http://127.0.0.1:3000
```

Set `WORKFORCE_SERVICE_KEY` to the same secret for the gateway and Workforce. You can generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Workforce also needs `RESEND_API_KEY` and a verified sender in `RESET_EMAIL_FROM` to send password setup and reset links. Disable click tracking for those links. In production, use the public HTTPS origin and set `NODE_ENV=production`.

Keep Workforce private. The local gateway connects over loopback, and connections to non-loopback Workforce hosts require HTTPS with a trusted certificate. At the public edge, terminate HTTPS, forward `/api` to the gateway, and set `GATEWAY_TRUSTED_PROXIES` only to the proxy addresses or CIDRs you control. The proxy must sanitize forwarding headers. The gateway uses the resulting client IP for authentication limits.

An authorized operator should apply migrations, confirm the intended HR admin’s mailbox independently, and use an existing department ID. To initialize a new department, an authorized database operator can run `INSERT INTO departments (code, name) VALUES ('HR', 'Human Resources');` in `workforce_db` and obtain its ID with `SELECT id FROM departments WHERE code = 'HR';`.

```bash
npm run build -w apps/workforce-service
npm run admin:provision -w apps/workforce-service -- \
  --employee-number HR-0001 --full-name "Initial HR Admin" \
  --email hr.admin@example.com --department 1 --timezone Asia/Jakarta
```

Use the verified mailbox and actual department ID in this command. It creates the first HR admin with no usable password and refuses to run if an HR admin already exists. New employees set their first password the same way.

### Try the API

Point an API client with cookie storage at the gateway. On local writes, send `Origin: http://127.0.0.1:3000` or the exact origin you configured. Send JSON with `Content-Type: application/json` on POST and PATCH.

1. Send `POST /api/auth/password-reset/request` with `{ "email": "hr.admin@example.com" }`, using the account’s actual email. A `202` means the request was accepted. Check that mailbox for the setup link.
2. Copy the value after `#token=` from the link. Send it as `token`, along with the new `password`, in the JSON body of `POST /api/auth/password-reset/confirm`. This API step works before the web reset form is available. A successful reset returns `204`.
3. Send the email and password to `POST /api/auth/login`. Save the session cookie from the response, then send it with `GET /api/auth/me`. The returned profile includes the employee’s ID and role.
4. Send `POST /api/auth/logout` with the cookie and an empty JSON object. A subsequent call to `/api/auth/me` with the old cookie returns `401`.

Keep passwords, session cookies, and emailed tokens out of terminal history and shared logs. Browser clients can let the browser manage the cookie. The gateway marks authentication responses with `Cache-Control: no-store`.

### Browser API

| Method and path | Request and result |
| --- | --- |
| `POST /api/auth/login` | `{ email, password }` returns `200` with the employee and sets the session cookie. Invalid credentials, unset passwords, and inactive accounts return `401`. |
| `POST /api/auth/logout` | `{}` returns `204`, revokes the presented session if present, and clears the cookie. |
| `GET /api/auth/me` | Returns `200` with the authenticated employee or `401` for a missing, invalid, expired, or revoked session or an inactive account. |
| `POST /api/auth/password-reset/request` | `{ email }` returns an empty `202` for any syntactically valid address within rate limits. Active account owners receive a link if one is due. |
| `POST /api/auth/password-reset/confirm` | `{ token, password }` returns `204` and requires a fresh login. Passwords must contain at least 15 Unicode code points and at most 128 UTF-16 code units. An invalid, expired, or consumed token returns `400`. |
| `GET /api/employees?afterId=123&limit=50` | HR only. Returns `{ items, nextAfterId }` in ascending ID order, including inactive accounts. Both parameters are optional, and the limit is 1–100. |
| `GET /api/employees/:id` | HR only. Returns an employee or `404`. |
| `POST /api/employees` | HR only. Returns `201` with the new employee. Requires `employeeNumber`, `fullName`, `email`, `departmentId`, and `workTimezone`. The initial role is `EMPLOYEE`, and `isActive` defaults to `true`. |
| `PATCH /api/employees/:id` | HR only. Returns `200` with the updated employee. Accepts the same fields plus role changes on existing accounts. Send `{ "isActive": false }` to deactivate an account and preserve historical references. |
| `DELETE /api/employees/:id` | HR only. Returns `204` after deactivation and preserves the employee record and its historical references. |
| `GET /api/departments` | HR only. Returns the department IDs, codes, and names for employee forms. |

Employee responses contain `id`, `employeeNumber`, `fullName`, `email`, `departmentId`, `role`, `isActive`, `workTimezone`, `createdAt`, and `updatedAt`. Audit timestamps are UTC. Employee numbers use 1–32 letters, digits, periods, underscores, or hyphens and start with a letter or digit. Email is trimmed and lowercased. The allowed timezones are `Asia/Jakarta`, `Asia/Makassar`, and `Asia/Jayapura`. Invalid fields or department references yield `400`. Duplicate employee numbers or emails yield `409`. An authenticated employee without HR privileges receives `403` on HR routes. HR admins can promote or demote other employees. Workforce rejects self-deactivation and self-demotion. The assessment specifies who can create accounts but leaves authority to change another account’s role open. Confirm this policy before deployment.

### Session and reset lifecycle

- HTTPS uses an eight-hour, host-only `__Host-wfh_session` cookie with `Secure`, `HttpOnly`, `SameSite=Strict`, and `Path=/`. The loopback HTTP cookie is named `wfh_local_session`. Each login issues an independent 256-bit random session token, and Workforce stores its SHA-256 digest.
- Workforce resolves the current role from MySQL for protected requests. Password reset, role changes, active-status changes, and email changes revoke all of the affected employee’s sessions and clear any outstanding reset credential in the same transaction. An email change also clears the old password so the owner of the new mailbox must set one. Passwords use salted scrypt.
- Reset emails link to `/reset-password#token=…` on the configured origin. The future React page should extract and clear the fragment, use a no-referrer policy, and send the token only in the JSON confirmation body. Workforce accepts one outstanding token per employee for 30 minutes and sends the email asynchronously. Delivery currently runs in-process. A provider failure is logged without request data, and the user can retry within the rate limits. Authentication limits are per source, account where applicable, and service instance.
- For each protected Attendance request, the gateway calls the service-authenticated `GET /internal/auth/me` to get the employee ID and current role. The gateway builds this request from its own service key and the browser session cookie.

### Verify authentication and roles

Run the following from the repository root against a disposable MySQL database with the Workforce migrations applied and its CA certificate configured. The integration suite starts both APIs, signs in with test accounts, checks access for both roles, follows a password reset, and checks that revoked sessions get `401`. It captures the outgoing Resend request in memory, so you can run it without a mail account.

```bash
npm run build -w apps/api-gateway
WORKFORCE_PHASE4_E2E=1 npm run test:e2e -w apps/workforce-service
```

## Implementation status

| Phase | Scope and status |
|---|---|
| 1 | Completed. npm workspaces, TypeScript/ESM, NestJS services and React scaffold. |
| 2 | Service-owned MySQL databases and gateway health communication implemented. Compose currently runs only MySQL. Application containers remain for Phase 8. |
| 3A–3C | TypeORM integration, local database TLS, Workforce schema and forward migration tooling implemented. Production hostname verification remains outstanding. |
| 4A | Authentication, password setup/reset, logout, RBAC, first-admin provisioning and HR employee CRUD implemented. |
| 4B | Completed and reverified. The eight Attendance tables, historical snapshots, constraints and writer grants support the Phase 5 runtime. |
| **5** | **Implemented and verified on disposable TLS MySQL 8.4.13.** Per-request Workforce identity, pinned gateway mTLS, schedule administration, transactional CICO, 24-hour replay, employee history, HR monitoring and manual review. Includes concurrency tests and preliminary backend measurements. |
| **6** | **Implemented; verification record linked below.** Real photos, bounded local UltraFace detection, native ML-KEM envelope encryption, private durable storage, audited HR retrieval, immutable review integration and separate maintenance retention/reconciliation. Production deployment and representative detector accuracy/capacity validation remain outstanding. |
| 7 | Planned. React login/reset, camera permission/capture/retake, manual upload, history, HR directory, monitoring and review. HR can review evidence and read historical punches. |
| 8 | Planned. Application containers, HTTPS, cross-application and performance tests, GitHub Actions, demonstration and delivery. |

Tests accompany each phase. Employee and HR attendance screens arrive in Phase 7.

### Verify Phase 6

```bash
npm run test:phase6 -w apps/attendance-service
npm run evidence:benchmark -w apps/attendance-service
```

The disposable runner includes all earlier schema, Workforce and attendance checks, plus actual image/face/crypto/storage/retrieval/retention tests and authenticated HTTP measurements. [Commands, limitations, results and storage estimates](docs/phase6-verification.md) · [Implementation report and handoff](docs/phase6-implementation-report.md).

### Verify Phase 5

```bash
npm run test:phase5 -w apps/attendance-service
```

The runner creates disposable infrastructure, tests the gateway and both services, and prints throughput, latency percentiles and query plans. [Verification guide and measured results](docs/phase5-verification.md)

### Try the Phase 4B check

With dependencies installed and Docker running, use Bash and OpenSSL to run this check from the repository root.

```bash
npm run test:schema -w apps/attendance-service
```

This command starts a separate MySQL 8.4 instance, uses its own credentials and CA, exercises the migration in both directions and checks sample shifts. Look for the passing Vitest summary and the runtime-grants success message. Its temporary container is removed on exit. The check can run with the development database stopped.

For an existing database, start with the MySQL inspection and migration status commands in [Database design and migrations](docs/database.md). The [Attendance design and verification record](docs/attendance-schema.md) explains what the database enforces, how overnight attendance works, the open break policy and the remaining work.

## Project Context

This repository by 'additionalSass' is an independent technical assessment submission. It is not an official system of Dexa Group Indonesia.

All demo employee records and attendance data will be synthetic.

## External References

- [NestJS Documentation](https://docs.nestjs.com/)
- [React Documentation](https://react.dev/)
- [MySQL 8.4 Reference Manual](https://dev.mysql.com/doc/refman/8.4/en/)
- [TypeORM Documentation](https://typeorm.io/)
- [Node.js Crypto API](https://nodejs.org/api/crypto.html)
- [OpenAPI Specification](https://spec.openapis.org/)
- [Docker Documentation](https://docs.docker.com/)
