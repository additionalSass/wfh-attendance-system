# Full-Stack WFH Attendance System

A full-stack, microservices-based application developed as part of the Software Engineering's practical Technical Assessment for Dexa Group Indonesia in December 2026. 

Employees can sign in, check their shift, and clock in or out with a live webcam photo or a manual upload. MySQL records the official time. The app supports Indonesian WIB, WITA, and WIT, including overnight shifts.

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

The system is organized as a monorepo containing three runnable NestJS applications and one React frontend application.

| Application | Responsibility | Default Development Port |
|---|---|---:|
| API Gateway | Client-facing API and inter-service communication | 3000 |
| Workforce Service | Authentication, authorization, and employee management | 3001 |
| Attendance Service | Attendance processing, shift policies, and photographic evidence | 3002 |
| Web | Employee and HR administrator interfaces | 5173 |

The Workforce and Attendance services own separate MySQL databases and use independent database credentials. The API Gateway does not directly access either database.

## Run it

Use Node 26.14.0 and Docker with Compose. The [local demo guide](docs/local-demo.md) walks through MySQL, certificates, photo keys, the first HR account, and both browser workflows.

## Run the checks

```bash
npm ci
npm run build
npm run lint
npm test --workspaces --if-present
npm run test:e2e -w apps/api-gateway
npm exec -w apps/web -- playwright install chromium
npm run test:phase7 -w apps/web
```

Build before running unit tests so the compiled image worker is available. The last command runs MySQL migrations, service integration tests, performance checks, and Chromium workflows using a temporary database and test mailbox.

See the [API reference](docs/attendance-api.md), [database notes](docs/database.md), [photo storage and retention](docs/evidence.md), and [location settings](docs/attendance-location.md).
