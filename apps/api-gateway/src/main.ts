import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const envFile = new URL('../../../.env', import.meta.url);
  if (existsSync(envFile)) loadEnvFile(envFile);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '16kb' });
  const trustedProxies = process.env.GATEWAY_TRUSTED_PROXIES;
  if (trustedProxies) app.set('trust proxy', trustedProxies);
  await app.listen(
    Number(process.env.GATEWAY_PORT ?? 3000),
    process.env.HOST ?? '127.0.0.1',
  );
}
await bootstrap();
