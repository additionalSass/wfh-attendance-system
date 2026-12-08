import { isIP } from 'node:net';
import { admitPhoto } from './upload-budget.js';
import {
  Controller,
  Res,
  StreamableFile,
  Get,
  Post,
  Req,
  Body,
  Inject,
  UseGuards,
  HttpCode,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BrowserRequestGuard, browserToken } from './browser-session.js';
import { WorkforceClient } from './workforce-client.js';
import {
  AttendanceClient,
  gatewayError,
  verifiedActor,
} from './attendance-client.js';

const list = 'hr/attendance';
const assignment = list + '/employees/:employeeId/assignments';
const assignmentTimezone = assignment + '/:id/timezones';
const photo = list + '/evidence/:id';
const getPaths = [
  'attendance/current',
  'attendance/history',
  'attendance/sessions/:id',
  list,
  list + '/sessions/:id',
  list + '/evidence/pending',
  photo,
  photo + '/reviews',
  photo + '/photo',
  photo + '/audit',
  assignment,
  assignmentTimezone,
  list + '/policies',
];
const punchPaths = ['attendance/check-in', 'attendance/check-out'];
const bad = (field: string) =>
  gatewayError(400, 'INVALID_INPUT', `Invalid ${field}`);
const directoryUnavailable = () =>
  gatewayError(
    503,
    'WORKFORCE_UNAVAILABLE',
    'Workforce verification is unavailable',
  );
type Summary = {
  id: number;
  employeeNumber: string;
  fullName: string;
  isActive: boolean;
};

@Controller('api')
@UseGuards(BrowserRequestGuard)
export class GatewayAttendance {
  constructor(
    @Inject(WorkforceClient) private readonly workforce: WorkforceClient,
    @Inject(AttendanceClient) private readonly attendance: AttendanceClient,
  ) {}
  private async lookup(req: Request, path: string) {
    try {
      return await this.workforce.request(req, path, undefined, 'GET');
    } catch (error) {
      if (
        error instanceof HttpException &&
        [400, 401, 403, 404, 429].includes(error.getStatus())
      ) {
        const s = error.getStatus();
        if (path === 'auth/me' && s !== 401) throw directoryUnavailable();
        throw gatewayError(
          s,
          s === 401
            ? 'SESSION_REQUIRED'
            : s === 404
              ? 'NOT_FOUND'
              : 'WORKFORCE_REFUSED',
          s === 401
            ? 'A valid session is required'
            : s === 404
              ? 'Employee not found'
              : 'Workforce rejected the request',
        );
      }
      throw directoryUnavailable();
    }
  }
  private async forward(req: Request, body?: unknown) {
    if (!browserToken(req))
      throw gatewayError(
        401,
        'SESSION_REQUIRED',
        'A valid session is required',
      );
    const actor = verifiedActor(await this.lookup(req, 'auth/me'));
    // Use registered literal route segments and strictly numeric parameters only.
    let route = (req.route.path as string).slice('/api/'.length);
    for (const [name, v] of Object.entries(req.params)) {
      if (
        typeof v !== 'string' ||
        !/^[1-9]\d{0,9}$/u.test(v) ||
        Number(v) > 4294967295
      )
        throw bad(name);
      route = route.replace(':' + name, v);
    }
    if (punchPaths.includes(route) && !admitPhoto(actor.id))
      throw gatewayError(
        429,
        'UPLOAD_RATE_LIMIT',
        'Photo submission rate exceeded',
      );
    const hr = route.startsWith('hr/');
    if (hr && actor.role !== 'HR_ADMIN')
      throw gatewayError(
        403,
        'HR_REQUIRED',
        'HR administrator access required',
      );
    const headers: Record<string, string> = {
      'x-attendance-actor': JSON.stringify(actor),
    };
    if (punchPaths.includes(route)) {
      // Express derives req.ip from the socket and explicitly trusted proxies only.
      // Never forward browser-supplied x-attendance-client-ip.
      const clientIp = req.ip?.replace(/^::ffff:/iu, '');
      if (clientIp && isIP(clientIp))
        headers['x-attendance-client-ip'] = clientIp;
      const location = req.get('x-attendance-location');
      if (location !== undefined) {
        if (Buffer.byteLength(location) > 512) throw bad('location');
        headers['x-attendance-location'] = location;
      }
    }
    const key = req.get('idempotency-key');
    if (key !== undefined) headers['idempotency-key'] = key;
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v !== 'string') throw bad(k);
      query.set(k, v);
    }
    if (
      req.method === 'POST' &&
      req.params.employeeId &&
      (route.endsWith('/assignments') || route.endsWith('/timezones'))
    ) {
      const profile = await this.lookup(
        req,
        'employees/' + req.params.employeeId,
      );
      if (
        !profile ||
        typeof profile !== 'object' ||
        !('id' in profile) ||
        profile.id !== Number(req.params.employeeId)
      )
        throw directoryUnavailable();
      if ('isActive' in profile && profile.isActive === false)
        throw gatewayError(409, 'INACTIVE_EMPLOYEE', 'Employee is inactive');
      headers['x-assignment-zone'] = verifiedActor(profile).workTimezone;
    }
    if (route === list && query.has('employeeNumber')) {
      const number = query.get('employeeNumber')!;
      if (
        query.has('employeeId') ||
        !/^[a-z0-9][a-z0-9._-]{0,31}$/iu.test(number)
      )
        throw bad('employeeNumber');
      const people = (await this.lookup(
        req,
        'employee-summaries?employeeNumber=' + encodeURIComponent(number),
      )) as Summary[];
      if (!people.length)
        throw gatewayError(404, 'NOT_FOUND', 'Employee number not found');
      query.delete('employeeNumber');
      query.set('employeeId', String(people[0].id));
    }
    const result = await this.attendance.call(
      '/internal/' + route + (query.size ? '?' + query.toString() : ''),
      req.method === 'HEAD' ? 'GET' : req.method,
      headers,
      body,
      route.endsWith('/photo'),
    );
    if (route === list || route === list + '/evidence/pending') {
      const data = result as { items: { employeeId: number }[] };
      const ids = [...new Set(data.items.map((r) => r.employeeId))];
      if (ids.length) {
        const people = (await this.lookup(
          req,
          'employee-summaries?ids=' + ids.join(','),
        )) as Summary[];
        const directory = new Map(people.map((p) => [p.id, p]));
        return {
          ...data,
          items: data.items.map((r) => ({
            ...r,
            employee: directory.get(r.employeeId) ?? null,
          })),
        };
      }
    }
    return result;
  }
  @Get(getPaths)
  async read(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.forward(req);
    if (Buffer.isBuffer(result)) {
      res.set({
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline; filename="attendance-evidence.jpg"',
      });
      return new StreamableFile(result, { type: 'image/jpeg' });
    }
    return result;
  }
  @Post([
    ...punchPaths,
    photo + '/review',
    assignment + '/:id/close',
    assignmentTimezone + '/:timezoneId/close',
  ])
  @HttpCode(200)
  submit(@Req() req: Request, @Body() body: unknown) {
    return this.forward(req, body);
  }
  @Post([list + '/policies', assignment, assignmentTimezone])
  create(@Req() req: Request, @Body() body: unknown) {
    return this.forward(req, body);
  }
}
