import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { browserToken, isLoopback } from './browser-session.js';
import { serviceUrl } from './service-url.js';

@Injectable()
export class WorkforceClient {
  async request(
    request: Request,
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const service = URL.parse(serviceUrl('WORKFORCE'));
    const key = process.env.WORKFORCE_SERVICE_KEY ?? '';
    if (
      !service ||
      service.href !== `${service.origin}/` ||
      (service.protocol !== 'https:' &&
        (service.protocol !== 'http:' || !isLoopback(service.hostname))) ||
      !/^[A-Za-z0-9_-]{43}$/u.test(key)
    ) {
      throw new ServiceUnavailableException('Workforce is unavailable');
    }
    const token = browserToken(request);
    const headers = new Headers({
      'x-workforce-service-key': key,
      'x-workforce-client-ip': request.ip ?? '',
    });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (body !== undefined) headers.set('Content-Type', 'application/json');

    let upstream: globalThis.Response;
    try {
      upstream = await fetch(new URL(`/internal/${path}`, service), {
        method: request.method === 'HEAD' ? 'GET' : request.method,
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
    } catch (error) {
  if (
    error instanceof Error &&
    error.name === 'TimeoutError'
  ) {
    throw new GatewayTimeoutException(
      'Workforce request timed out',
    );
  }

  throw new BadGatewayException(
    'Workforce communication failed',
  );
}
    if (upstream.status === 204) return undefined;
    const payload: unknown = await upstream.json().catch(() => undefined);
    if (upstream.ok) {
      if (payload !== undefined || upstream.status === 202) return payload;
      throw new BadGatewayException('Invalid Workforce response');
    }
    if (
      [400, 401, 403, 404, 409, 429].includes(upstream.status) &&
      payload &&
      typeof payload === 'object' &&
      'message' in payload &&
      typeof payload.message === 'string'
    ) {
      throw new HttpException(payload.message, upstream.status);
    }
    throw new ServiceUnavailableException('Workforce is unavailable');
  }
}
