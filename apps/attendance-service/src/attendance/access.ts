import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TLSSocket } from 'node:tls';
import { Inject, Injectable, createParamDecorator } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import {
  AttendanceError,
  choice,
  fields,
  integer,
  zones,
  requireHr,
} from './input.js';
import type { Actor } from './input.js';

export function serverTls(config: ConfigService) {
  return {
    ca: readFileSync(config.getOrThrow<string>('ATTENDANCE_TLS_CA')),
    key: readFileSync(config.getOrThrow<string>('ATTENDANCE_TLS_KEY')),
    cert: readFileSync(config.getOrThrow<string>('ATTENDANCE_TLS_CERT')),
    minVersion: 'TLSv1.3' as const,
    requestCert: true,
    rejectUnauthorized: true,
  };
}
@Injectable()
export class GatewayPeer implements CanActivate {
  private readonly gateway: Buffer;
  constructor(@Inject(ConfigService) config: ConfigService) {
    this.gateway = new X509Certificate(
      readFileSync(config.getOrThrow<string>('GATEWAY_TLS_CERT')),
    ).raw;
  }
  canActivate(context: ExecutionContext) {
    const { socket } = context.switchToHttp().getRequest<Request>();
    if (
      !(socket instanceof TLSSocket) ||
      !socket.authorized ||
      !socket.getPeerCertificate().raw?.equals(this.gateway)
    )
      throw new AttendanceError(
        401,
        'UNTRUSTED_PEER',
        'Trusted gateway required',
      );
    return true;
  }
}
type InternalRequest = Request & { actor: Actor };
@Injectable()
export class IdentityGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<InternalRequest>();
    try {
      const b = fields(JSON.parse(req.get('x-attendance-actor') ?? ''), [
        'id',
        'departmentId',
        'role',
        'workTimezone',
        'isActive',
      ]);
      if (b.isActive !== true) throw new Error();
      req.actor = {
        id: integer(b.id, 'id'),
        departmentId: integer(b.departmentId, 'departmentId'),
        workTimezone: choice(b.workTimezone, 'workTimezone', zones),
        role: choice(b.role, 'role', ['HR_ADMIN', 'EMPLOYEE']),
        isActive: true,
      };
    } catch {
      throw new AttendanceError(
        401,
        'INVALID_IDENTITY',
        'Verified active identity required',
      );
    }
    return true;
  }
}
@Injectable()
export class HrGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    requireHr(context.switchToHttp().getRequest<InternalRequest>().actor);
    return true;
  }
}
export const CurrentActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<InternalRequest>().actor,
);
