import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const {
    WORKFORCE_TLS_CERT: cert,
    WORKFORCE_TLS_KEY: key,
    HOST: host = '127.0.0.1',
  } = process.env;
  const httpsOptions =
    cert && key
      ? {
          cert: readFileSync(cert),
          key: readFileSync(key),
          minVersion: 'TLSv1.3' as const,
        }
      : undefined;
  if (
    !httpsOptions &&
    (cert || key || !['127.0.0.1', '::1', 'localhost'].includes(host))
  )
    throw new Error(
      'Configure Workforce TLS before binding a network interface',
    );
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    httpsOptions,
  });
  app.useBodyParser('json', { limit: '16kb', inflate: false });
  await app.listen(Number(process.env.WORKFORCE_PORT ?? 3001), host);
}
await bootstrap();
