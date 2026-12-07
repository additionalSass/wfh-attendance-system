# API gateway

The NestJS gateway serves the browser API, resolves sessions through Workforce, and forwards verified attendance requests over mTLS.

Run `npm run dev:gateway` from the repo root after configuring both services. See the [local setup](../../docs/local-demo.md) and [API routes](../../docs/attendance-api.md).

The [HTTPS stack guide](../../docs/deployment.md) covers image builds, service configuration and operations.
