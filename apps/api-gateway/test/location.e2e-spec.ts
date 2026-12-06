import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AttendanceClient } from '../src/attendance-client.js';
import { WorkforceClient } from '../src/workforce-client.js';
import { configureGatewayHttp } from '../src/http.js';

describe('gateway location and IP trust boundary', () => {
  let app: NestExpressApplication;
  const actor = {
    id: 7,
    departmentId: 3,
    role: 'EMPLOYEE',
    workTimezone: 'Asia/Jakarta',
    isActive: true,
  };
  const call = vi
    .fn()
    .mockResolvedValue({
      eventId: 1,
      sessionId: 2,
      eventType: 'CHECK_IN',
      submittedAt: '2026-12-06T01:00:00.000000Z',
    });
  const lookup = vi.fn().mockResolvedValue(actor);
  beforeAll(async () => {
    vi.stubEnv('PUBLIC_APP_ORIGIN', 'http://127.0.0.1:3000');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('GATEWAY_TRUSTED_PROXIES', '');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AttendanceClient)
      .useValue({ call })
      .overrideProvider(WorkforceClient)
      .useValue({ request: lookup })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureGatewayHttp(app);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    call.mockClear();
    lookup.mockClear();
    app.set('trust proxy', false);
  });
  const punch = () =>
    request(app.getHttpServer())
      .post('/api/attendance/check-in?source=MANUAL')
      .set('Origin', 'http://127.0.0.1:3000')
      .set('Cookie', 'wfh_local_session=' + 'a'.repeat(43))
      .set('Idempotency-Key', 'trusted-location')
      .type('application/octet-stream');
  it('forwards lightweight location JSON and the observed IP while ignoring spoofed internal/IP headers', async () => {
    const location = JSON.stringify({ status: 'PERMISSION_DENIED' });
    const bytes = Buffer.from('test-photo');
    await punch()
      .set('X-Attendance-Location', location)
      .set('X-Attendance-Client-IP', '203.0.113.7')
      .set('X-Forwarded-For', '203.0.113.8')
      .set('X-Attendance-Actor', JSON.stringify({ ...actor, role: 'HR_ADMIN' }))
      .send(bytes)
      .expect(200);
    expect(call).toHaveBeenCalledWith(
      '/internal/attendance/check-in?source=MANUAL',
      'POST',
      {
        'x-attendance-actor': JSON.stringify(actor),
        'x-attendance-client-ip': '127.0.0.1',
        'x-attendance-location': location,
        'idempotency-key': 'trusted-location',
      },
      bytes,
      false,
    );
  });
  it('uses a forwarded address only when the socket proxy is explicitly trusted', async () => {
    app.set('trust proxy', 'loopback');
    await punch()
      .set('X-Forwarded-For', '203.0.113.9')
      .set('X-Attendance-Client-IP', '203.0.113.7')
      .send(Buffer.from('photo'))
      .expect(200);
    expect(call.mock.calls[0][2]['x-attendance-client-ip']).toBe('203.0.113.9');
  });
  it('rejects oversized location metadata before contacting Attendance', async () => {
    await punch()
      .set('X-Attendance-Location', 'x'.repeat(513))
      .send(Buffer.from('photo'))
      .expect(400);
    expect(call).not.toHaveBeenCalled();
  });
  it('does not forward browser cookies or arbitrary headers to Attendance', async () => {
    await punch()
      .set('X-Arbitrary', 'secret')
      .send(Buffer.from('photo'))
      .expect(200);
    const headers = call.mock.calls[0][2];
    expect(headers.cookie).toBeUndefined();
    expect(headers['x-arbitrary']).toBeUndefined();
    expect(headers['x-attendance-location']).toBeUndefined();
  });
});
