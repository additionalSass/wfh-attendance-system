import { uploadBudget } from './upload-budget.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
export function configureGatewayHttp(app: NestExpressApplication) {
  app.use(uploadBudget(/^\/api\/attendance\/check-(in|out)(?:\?|$)/u));
  app.useBodyParser('raw', {
    type: (req) =>
      req.method === 'POST' &&
      /^\/api\/attendance\/check-(in|out)\/?(?:\?|$)/iu.test(req.url ?? '') &&
      req.headers['content-type']?.split(';')[0].trim().toLowerCase() ===
        'application/octet-stream',
    limit: '5mb',
    inflate: false,
  });
  app.useBodyParser('json', { limit: '16kb' });
  const trustedProxies = process.env.GATEWAY_TRUSTED_PROXIES;
  if (trustedProxies) app.set('trust proxy', trustedProxies);
}
