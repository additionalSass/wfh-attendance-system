import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: '16kb' });
  await app.listen(
    Number(process.env.WORKFORCE_PORT ?? 3001),
    process.env.HOST ?? '127.0.0.1',
  );
}
await bootstrap();
