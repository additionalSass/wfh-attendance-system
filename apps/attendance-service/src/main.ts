import { uploadBudget } from './attendance/upload-budget.js';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { serverTls } from './attendance/access.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  httpsOptions: serverTls(new ConfigService()),
  bodyParser: false,
});
const punch = /^\/internal\/attendance\/check-(in|out)\/?(?:\?|$)/iu;
app.use(uploadBudget(punch));
app.useBodyParser('raw', {
  type: (req) =>
    req.method === 'POST' &&
    punch.test(req.url ?? '') &&
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() ===
      'application/octet-stream',
  limit: '5mb',
  inflate: false,
});
app.useBodyParser('json', { limit: '16kb', inflate: false });
await app.listen(
  Number(process.env.ATTENDANCE_PORT ?? 3002),
  process.env.HOST ?? '127.0.0.1',
);
