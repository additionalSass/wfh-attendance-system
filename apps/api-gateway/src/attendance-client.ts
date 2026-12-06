import { request, Agent } from 'node:https';
import { readFileSync } from 'node:fs';
import { HttpException, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { serviceUrl } from './service-url.js';

export function gatewayError(status: number, code: string, message: string) {
  return new HttpException({ statusCode: status, code, message }, status);
}
export const unavailable = () =>
  gatewayError(503, 'ATTENDANCE_UNAVAILABLE', 'Attendance is unavailable');
const zones = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
export function verifiedActor(profile: unknown) {
  if (!profile || typeof profile !== 'object') throw unavailable();
  const { id, departmentId, role, workTimezone, isActive } = profile as Record<
    string,
    unknown
  >;
  const validId = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 4294967295;
  if (
    !validId(id) ||
    !validId(departmentId) ||
    typeof workTimezone !== 'string' ||
    !zones.includes(workTimezone) ||
    (role !== 'HR_ADMIN' && role !== 'EMPLOYEE') ||
    isActive !== true
  )
    throw unavailable();
  return { id, departmentId, role, workTimezone, isActive };
}
@Injectable()
export class AttendanceClient implements OnModuleDestroy {
  private agent?: Agent;
  onModuleDestroy() {
    this.agent?.destroy();
  }
  async call(
    path: string,
    method = 'GET',
    headers: Record<string, string> = {},
    body?: unknown,
    photo = false,
  ): Promise<unknown> {
    const url = URL.parse(serviceUrl('ATTENDANCE'));
    if (!url || url.protocol !== 'https:' || url.href !== url.origin + '/')
      throw unavailable();
    const payload =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body));
    if (payload)
      headers['content-type'] = Buffer.isBuffer(body)
        ? 'application/octet-stream'
        : 'application/json';
    try {
      this.agent ??= new Agent({
        ca: readFileSync(process.env.ATTENDANCE_TLS_CA!),
        cert: readFileSync(process.env.GATEWAY_TLS_CERT!),
        key: readFileSync(process.env.GATEWAY_TLS_KEY!),
        minVersion: 'TLSv1.3',
        rejectUnauthorized: true,
        maxSockets: 32,
      });
      return await new Promise((resolve, reject) => {
        const req = request(
          url,
          {
            agent: this.agent,
            path,
            method,
            headers,
            signal: AbortSignal.timeout(20000),
          },
          (res) => {
            const chunks: Buffer[] = [];
            let length = 0;
            res.on('data', (chunk: Buffer) => {
              length += chunk.length;
              if (length > (photo ? 5 * 1024 * 1024 : 1024 * 1024))
                res.destroy(new Error('Response too large'));
              else chunks.push(chunk);
            });
            res.on('error', reject);
            res.on('end', () => {
              try {
                if (photo && res.statusCode === 200) {
                  if (res.headers['content-type']?.split(';')[0] !== 'image/jpeg') { reject(unavailable()); return; }
                  resolve(Buffer.concat(chunks)); return;
                }
                const data = JSON.parse(Buffer.concat(chunks).toString());
                const status = res.statusCode ?? 503;
                if (status >= 200 && status < 300) resolve(data);
                else if (
                  [400, 403, 404, 409, 410, 413, 429, 503].includes(status) &&
                  typeof data.code === 'string' &&
                  /^[A-Z_]{2,48}$/u.test(data.code) &&
                  typeof data.message === 'string'
                )
                  reject(gatewayError(status, data.code, data.message));
                else reject(unavailable());
              } catch {
                reject(unavailable());
              }
            });
          },
        );
        req.on('error', reject);
        req.end(payload);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
  }
}
