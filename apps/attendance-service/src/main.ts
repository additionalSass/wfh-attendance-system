import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(
    Number(process.env.ATTENDANCE_PORT ?? 3002),
  process.env.HOST ?? '127.0.0.1',);
}
await bootstrap();
