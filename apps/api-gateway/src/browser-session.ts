import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';

export function isLoopback(host: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(host);
}

export function browserSession() {
  const origin = URL.parse(
    process.env.PUBLIC_APP_ORIGIN ?? 'http://127.0.0.1:3000',
  );
  const secure = origin?.protocol === 'https:';
  if (
    !origin ||
    origin.href !== `${origin.origin}/` ||
    (!secure &&
      (process.env.NODE_ENV === 'production' ||
        origin.protocol !== 'http:' ||
        !isLoopback(origin.hostname)))
  ) {
    throw new ServiceUnavailableException('Browser access is unavailable');
  }
  const cookieName = secure ? '__Host-wfh_session' : 'wfh_local_session';
  const options: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
  };
  return { origin: origin.origin, cookieName, options };
}

export function browserToken(request: Request) {
  const { cookieName } = browserSession();
  const cookies = request
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`));
  if (cookies?.length !== 1) return undefined;
  const token = cookies[0].slice(cookieName.length + 1);
  return /^[A-Za-z0-9_-]{43}$/u.test(token) ? token : undefined;
}

@Injectable()
export class BrowserRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    response.set('Cache-Control', 'no-store');
    response.set('Referrer-Policy', 'no-referrer');
    if (!['GET', 'HEAD'].includes(request.method)) {
      if (request.get('origin') !== browserSession().origin) {
        throw new ForbiddenException('Origin is not allowed');
      }
      const binary = /^\/api\/attendance\/check-(in|out)\/?$/iu.test(
        request.path,
      );
      const media = binary ? 'application/octet-stream' : 'application/json';
      if (request.method !== 'DELETE' && !request.is(media)) {
        throw new UnsupportedMediaTypeException('Use ' + media);
      }
    }
    return true;
  }
}
