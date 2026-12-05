import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Employee } from '../database/entities/employee.entity.js';
import { AuthService } from './auth.service.js';
import { tokenPattern } from './credentials.js';

export function sessionToken(request: Request) {
  return (
    /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(
      request.get('authorization') ?? '',
    )?.[1] ?? ''
  );
}

export type AdminRequest = Request & { employee: Employee };

@Injectable()
export class InternalGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext) {
    const key = this.config.get<string>('WORKFORCE_SERVICE_KEY') ?? '';
    if (!tokenPattern.test(key))
      throw new ServiceUnavailableException('Internal access is unavailable');
    const supplied =
      context
        .switchToHttp()
        .getRequest<Request>()
        .get('x-workforce-service-key') ?? '';
    if (
      !tokenPattern.test(supplied) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(key))
    ) {
      throw new ForbiddenException();
    }
    return true;
  }
}

@Injectable()
export class HrAdminGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const employee = await this.auth.authenticate(sessionToken(request));
    if (employee.role !== 'HR_ADMIN') throw new ForbiddenException();
    request.employee = employee;
    return true;
  }
}
