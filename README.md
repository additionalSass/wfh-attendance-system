# Full-Stack WFH Attendance System

A full-stack, microservices-based application developed as part of the Software Engineering's practical Technical Assessment for Dexa Group Indonesia in December 2026.

Employees can sign in, check their shift, and clock in or out with a live webcam photo or a manual upload. MySQL records the official time. The app supports Indonesian WIB, WITA, and WIT, including overnight shifts.

If an employee works from another province, HR can set the WFH timezone for the affected work dates from the employee’s schedule. The standard shift shows 08:00–17:00 in that timezone. Previously recorded sessions and their check-outs keep the timezone saved at check-in.

HR admins create and manage employee accounts, assign shifts, and filter attendance by date, employee, department, and status. They can view protected photos and review manual submissions. Attendance times stay read-only.

The React app uses a NestJS gateway. Two NestJS services each own a MySQL schema managed with TypeORM migrations. Workforce handles accounts and sessions. Attendance handles shifts, punches, and photo storage. Each stored photo uses a fresh ML-KEM-768 shared secret, HKDF-SHA-384, and AES-256-GCM.

## Fundamental Project Objectives

- Implement a maintainable microservices architecture using NestJS.
- Provide employee authentication and role-based access control.
- Support employee check-in and check-out with photographic evidence.
- Provide rudimentary employee management and attendance monitoring interfaces for HR administrators.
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
| Planned CI/CD | GitHub Actions |

## System Architecture

The system is organized as a microservices-based monorepo containing three runnable NestJS applications and one React frontend application.

## Run the whole application

From the checkout, use Linux or WSL2, Bash, OpenSSL and Docker Engine with the Compose plugin. On WSL2, keep the checkout in the Linux filesystem. Run as your regular Docker-enabled user. Docker supplies Node for the installation. The optional assessment scripts and native development use Node 26.14.0 on the host.

```bash
infrastructure/stack/stack init
infrastructure/stack/stack up
infrastructure/stack/stack compose cp web:/data/caddy/pki/authorities/local/root.crt secrets/stack/browser-root.crt
curl --fail --cacert secrets/stack/browser-root.crt --resolve wfh.localhost:8443:127.0.0.1 https://wfh.localhost:8443/health
```

Open **https://wfh.localhost:8443** after trusting the exported public certificate in your browser. The initial build installs the locked dependencies inside Docker. Run `init` once per installation. The setup uses its own Compose project and leaves the native development database alone.

If you build on a different machine, load or pull the verified images on the target and run `infrastructure/stack/stack up --no-build`. The same command applies migrations and waits for the HTTPS site to become ready. [Deploy prebuilt images](docs/deployment.md#deploy-images-built-on-another-machine)

For a synthetic walkthrough on a dedicated local assessment stack, run the following in a private terminal. It creates two accounts and a completed shift, tests photo retrieval across a restart, and displays temporary-use login details. The accounts persist until deactivated. To start with your organization's first admin instead, follow the deployment guide on an empty stack.

```bash
infrastructure/stack/verify-local --demo
```

[Container setup, first-admin commands, HTTPS, recovery and release](docs/deployment.md) · [Native development with MySQL in Docker](docs/local-demo.md)

## How the system fits together

| Process | Responsibility | Connections |
| --- | --- | --- |
| Caddy and React | Serves the built employee and HR workspaces, including direct links to a session or password reset | The browser uses one HTTPS origin. Caddy sends API calls to the gateway. |
| NestJS API Gateway | Checks the browser origin, handles the session cookie and obtains the active employee identity | Calls Workforce over TLS and Attendance with mutual TLS. Has no database login. |
| NestJS Workforce | Owns accounts, roles, password setup, revocation, and the employee directory | Own MySQL schema. Sends password links through Resend when configured. |
| NestJS Attendance | Owns schedules, immutable punch events, location, evidence and HR review decisions | Own MySQL schema and private photo directory. A separate maintenance login handles retention. |

MySQL supplies the official punch time. Shift calculations use Jakarta, Makassar or Jayapura local time, including shifts that cross midnight. Attendance sanitizes each image, checks for a face and encrypts the evidence using ML-KEM-768, HKDF-SHA-384 and AES-256-GCM. HR photo reads require a valid session and a successful audit write. A photo and a reported location cannot establish identity or prove where someone worked.

[Gateway routes and attendance rules](docs/attendance-api.md) · [Schemas, ownership and migrations](docs/database.md) · [Photo encryption, keys and retention](docs/evidence.md) · [Location and external providers](docs/attendance-location.md)

## Run the checks

Use a machine with Docker and access to the npm registry and Chromium download. Build first so the image-processing test can start the compiled worker. On a memory-constrained host, stop the assessment stack before running the database and browser suites.

```bash
export ONNXRUNTIME_NODE_INSTALL=skip
npm ci
npm run build
npm run typecheck
npm run lint
npm test --workspaces --if-present
npm run test:e2e -w apps/api-gateway
npm exec -w apps/web -- playwright install --with-deps chromium
npm run test:dev-proxy -w apps/web
npm run test:phase7 -w apps/web
```

The ONNX package includes the CPU runtime. The install setting skips optional accelerator downloads. The last command verifies both schemas, exercises concurrent writes and measures performance on temporary MySQL. It then starts a fresh database for the Chromium workflows, with the real gateway, both services and a local test mailbox. On an initialized, running local assessment stack, `infrastructure/stack/verify-local --browser` also signs into the packaged React app through Caddy.

## Recent delivery status

The complete Docker Compose installation is defined in [compose.stack.yaml](compose.stack.yaml) and launched by `infrastructure/stack/stack`. Its five running services are `web` with Caddy and the compiled React app, `gateway`, `workforce`, `attendance`, and `mysql`. All three NestJS backend applications and the web application run inside containers. Migration and retention commands run as separate one-off services. `docker-compose.yml` supports native development with Node processes on the host.

For an installation that has already been initialized, start it with its existing settings and inspect all five services.

```bash
infrastructure/stack/stack up
infrastructure/stack/stack compose ps
```
The local browser origin is **https://wfh.localhost:8443** with the default installation settings. Follow the certificate trust instructions above. Only Caddy publishes browser-facing ports. Backend services and MySQL communicate over the private Compose networks. Separate MySQL schemas and credentials give Workforce and Attendance ownership of their data. The gateway verifies the current employee before forwarding attendance requests.

The implemented Project includes employee login, camera capture or photo upload, database-authoritative check-in/check-out times and attendance history. HR can create, read, update and deactivate employee accounts, assign shifts, and view submitted attendance. Deactivation retains historical references. Original punches are read-only, while manual-evidence decisions are recorded separately. React components call the NestJS APIs through the same HTTPS origin.

CI verifies both the application and the packaged installation. The release workflow exports the four tested application images into a checksummed Linux x86-64 bundle, prepares a draft release and supports an optional SSH deployment through the configured production environment. Local verification exercised bundle installation, repeat installation, preserved attendance records and rejection of an altered checksum. The [deployment guide](docs/deployment.md#cost-and-release) explains target-host setup, environment variables, approval settings, maintenance and recovery.

Public DNS and certificate issuance, real mailbox delivery, GitHub-hosted runs and deployment to an external server still require the operator's configured environment.