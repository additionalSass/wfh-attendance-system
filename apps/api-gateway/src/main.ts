import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureGatewayHttp } from './http.js';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const envFile = new URL('../../../.env', import.meta.url);
  if (existsSync(envFile)) loadEnvFile(envFile);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  configureGatewayHttp(app);
  await app.listen(
    Number(process.env.GATEWAY_PORT ?? 3000),
    process.env.HOST ?? '127.0.0.1',
  );
}
await bootstrap();
