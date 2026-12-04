# Full-Stack WFH Attendance System

A full-stack, microservices-based application developed as part of the Software Engineering's practical Technical Assessment for Dexa Group Indonesia in December 2026.

## Overview

This project aims to provide a work-from-home attendance platform for employees and a monitoring system for HR administrators.

The application is designed to support Indonesian working environments, multiple time zones, configurable work schedules, photographic attendance evidence, and role-based access control.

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
cp .env.example .env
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

Follow the [database setup and verification commands](docs/database.md) to initialize each service schema and verify MySQL TLS.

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
- Planned session-based authentication and role-based authorization.
- Planned post-quantum protection of photographic evidence using ML-KEM-768 and authenticated encryption.

Photographic evidence is intended to support attendance recording rather than provide definitive proof of physical location, identity, or actual working hours.

## Implementation Status

| Milestone | Status |
|---|---|
| Project scaffolding and monorepo setup | Completed |
| Docker and MySQL infrastructure | Completed |
| Inter-service health communication | Completed |
| TypeORM integration and local database TLS | Completed |
| Workforce schema and service migration tooling | Implemented |
| Authentication and RBAC | Planned |
| Employee master-data management | Planned |
| Attendance business logic | Planned |
| Photo evidence and cryptography | Planned |
| Employee and HR interfaces | Planned |
| Automated testing and CI/CD | Planned |

## Documentation

Detailed requirements, architectural decisions, database design, security considerations, and test results will be maintained in the `docs/` directory throughout implementation.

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
