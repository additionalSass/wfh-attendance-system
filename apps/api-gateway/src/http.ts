import { uploadBudget } from './upload-budget.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
export function configureGatewayHttp(app: NestExpressApplication) {
  const punch = /^\/api\/attendance\/check-(in|out)\/?(?:\?|$)/iu;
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
  const trustedProxies = process.env.GATEWAY_TRUSTED_PROXIES;
  if (trustedProxies) app.set('trust proxy', trustedProxies);
}
