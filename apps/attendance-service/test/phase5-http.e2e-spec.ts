import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import type { Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { serverTls } from '../src/attendance/access.js';
import { EvidencePreparation } from '../src/attendance/evidence.js';
import { SyntheticPhoto, allDay, bytes } from './phase5-fixtures.js';

const origin = 'https://phase5.example.test';
const configured = (key: string) => readFileSync(process.env[key]!);
describe.skipIf(!process.env.PHASE5_TEST_SERVER)(
  'Attendance browser API through Workforce and pinned mTLS',
  () => {
    let gateway: NestExpressApplication,
      workforce: NestExpressApplication,
      real: NestExpressApplication,
      synthetic: NestExpressApplication;
    let workforceDb: DataSource,
      adminCookie: string,
      userCookie: string,
      otherCookie: string,
      userId: number,
      adminId: number,
      realUrl: string,
      testUrl: string;
    let sessionId: number, eventId: number;
    const preparation = new SyntheticPhoto();
    async function attendance(test: boolean) {
      const builder = Test.createTestingModule({ imports: [AppModule] });
      if (test)
        builder.overrideProvider(EvidencePreparation).useValue(preparation);
      const module = await builder.compile();
      const app = module.createNestApplication<NestExpressApplication>({
        httpsOptions: serverTls(new ConfigService()),
        bodyParser: false,
      });
      app.useBodyParser('raw', {
        type: 'application/octet-stream',
        limit: '5mb',
        inflate: false,
      });
      app.useBodyParser('json', { limit: '16kb', inflate: false });
      await app.listen(0, '127.0.0.1');
      return app;
    }
    async function external(name: string) {
      const file = new URL(`../../${name}/dist/app.module.js`, import.meta.url);
      const { AppModule: module } = (await import(file.href)) as {
        AppModule: Type<unknown>;
      };
      return Test.createTestingModule({ imports: [module] }).compile();
    }
    async function session(id: number) {
      const token = randomBytes(32).toString('base64url');
      await workforceDb.query(
        'INSERT INTO sessions(employee_id,token_hash,expires_at) VALUES (?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [id, createHash('sha256').update(token).digest()],
      );
      return '__Host-wfh_session=' + token;
    }
    beforeAll(async () => {
      expect(process.env.WORKFORCE_DB_NAME).toBe('workforce_5_test');
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('PUBLIC_APP_ORIGIN', origin);
      vi.stubEnv(
        'WORKFORCE_SERVICE_KEY',
        randomBytes(32).toString('base64url'),
      );
      workforce = (
        await external('workforce-service')
      ).createNestApplication<NestExpressApplication>();
      await workforce.listen(0, '127.0.0.1');
      vi.stubEnv('WORKFORCE_URL', await workforce.getUrl());
      workforceDb = workforce.get(DataSource);
      const [server] = await workforceDb.query(
        'SELECT DATABASE() db,@@server_uuid uuid',
      );
      expect(server).toEqual({
        db: 'workforce_5_test',
        uuid: process.env.PHASE5_TEST_SERVER,
      });
      await expect(
        workforceDb.query(
          'SELECT id FROM attendance_4b_test.attendance_events',
        ),
      ).rejects.toMatchObject({
        driverError: { code: 'ER_TABLEACCESS_DENIED_ERROR' },
      });
      const dept = await workforceDb.query(
        "INSERT INTO departments(code,name) VALUES ('P5','Fixture department')",
      );
      for (const [number, role] of [
        ['P5HR', 'HR_ADMIN'],
        ['P5EMP', 'EMPLOYEE'],
        ['P5OTHER', 'EMPLOYEE'],
      ]) {
        const r = await workforceDb.query(
          `INSERT INTO employees(employee_number,full_name,email,password_hash,department_id,role,work_timezone)
        VALUES (?,?,?,'unset',?,?,'Asia/Jayapura')`,
          [number, number, number + '@example.test', dept.insertId, role],
        );
        const cookie = await session(r.insertId);
        if (role === 'HR_ADMIN') {
          adminId = r.insertId;
          adminCookie = cookie;
        } else if (number === 'P5EMP') {
          userId = r.insertId;
          userCookie = cookie;
        } else otherCookie = cookie;
      }
      real = await attendance(false);
      synthetic = await attendance(true);
      realUrl = await real.getUrl();
      testUrl = await synthetic.getUrl();
      vi.stubEnv('ATTENDANCE_URL', realUrl);
      gateway = (
        await external('api-gateway')
      ).createNestApplication<NestExpressApplication>({ bodyParser: false });
      const { configureGatewayHttp } = await import(
        new URL('../../api-gateway/dist/http.js', import.meta.url).href
      );
      configureGatewayHttp(gateway);
      await gateway.listen(0, '127.0.0.1');
    }, 30000);
    afterAll(async () => {
      for (const app of [gateway, real, synthetic, workforce])
        await app?.close();
      vi.unstubAllEnvs();
    });
    const api = () => request(gateway.getHttpServer());
    const root = '/api/hr/attendance';
    const get = (path: string, cookie: string) =>
      api().get(path).set('Cookie', cookie);
    const post = (path: string, cookie: string) =>
      api().post(path).set('Cookie', cookie).set('Origin', origin);
    const location = JSON.stringify({
      status: 'CAPTURED',
      latitude: -6.123456,
      longitude: 106.123456,
      accuracyMeters: 25,
      capturedAt: '2026-12-06T01:02:03.123Z',
    });
    const punch = (cookie = userCookie) =>
      post('/api/attendance/check-in?source=MANUAL', cookie)
        .set('Idempotency-Key', 'http-in')
        .set('X-Attendance-Location', location)
        .type('application/octet-stream')
        .send(bytes);
    it('requires client TLS, the pinned leaf, and valid server hostname verification', async () => {
      function probe(options: https.RequestOptions) {
        return new Promise<number>((resolve, reject) => {
          const req = https.get(
            realUrl + '/health',
            { agent: false, ca: configured('ATTENDANCE_TLS_CA'), ...options },
            (r) => {
              r.resume();
              resolve(r.statusCode!);
            },
          );
          req.on('error', reject);
        });
      }
      await expect(probe({})).rejects.toThrow();
      await expect(
        probe({
          cert: configured('OTHER_TEST_CERT'),
          key: configured('OTHER_TEST_KEY'),
        }),
      ).resolves.toBe(401);
      await expect(
        probe({
          cert: configured('GATEWAY_TLS_CERT'),
          key: configured('GATEWAY_TLS_KEY'),
          servername: 'wrong.example.test',
        }),
      ).rejects.toThrow();
      await expect(
        probe({
          cert: configured('GATEWAY_TLS_CERT'),
          key: configured('GATEWAY_TLS_KEY'),
        }),
      ).resolves.toBe(200);
      await api().get('/health').expect(200);
    });
    it('verifies current identity, ignores forged headers and preserves origin and media requirements', async () => {
      await api()
        .get('/api/attendance/history')
        .set('x-attendance-actor', 'forged')
        .expect(401);
      await get(root, userCookie)
        .set(
          'x-attendance-actor',
          JSON.stringify({ id: adminId, role: 'HR_ADMIN' }),
        )
        .expect(403);
      await api()
        .post('/api/attendance/check-in')
        .set('Cookie', userCookie)
        .type('application/octet-stream')
        .send(bytes)
        .expect(403);
      await post('/api/attendance/check-in', userCookie)
        .send({ employeeId: adminId })
        .expect(415);
      const policy = await post(root + '/policies', adminCookie)
        .send({ ...allDay, code: 'HTTP' })
        .expect(201);
      const assign = await post(
        `${root}/employees/${userId}/assignments`,
        adminCookie,
      )
        .set('x-assignment-zone', 'Asia/Jakarta')
        .send({ policyVersionId: policy.body.id, effectiveFrom: '2024-01-01' })
        .expect(201);
      expect(assign.body.id).toBeGreaterThan(0);
      await post(root + '/employees/4294967294/assignments', adminCookie)
        .send({ policyVersionId: policy.body.id, effectiveFrom: '2024-01-01' })
        .expect(404);
      const current = await get('/api/attendance/current', userCookie).expect(
        200,
      );
      expect(current.body.shifts).toContainEqual(
        expect.objectContaining({
          status: 'NOT_CHECKED_IN',
          employeeId: userId,
          workTimezone: 'Asia/Jayapura',
        }),
      );
      const closed = await punch().expect(400);
      expect(closed.body.code).toBe('INVALID_PHOTO');
      expect(
        (await get('/api/attendance/history', userCookie).expect(200)).body
          .items,
      ).toEqual([]);
    });
    it('submits, replays on the normal service, monitors, reviews and checks out through the gateway', async () => {
      vi.stubEnv('ATTENDANCE_URL', testUrl);
      const first = await punch().expect(200);
      sessionId = first.body.sessionId;
      eventId = first.body.eventId;
      vi.stubEnv('ATTENDANCE_URL', realUrl);
      expect((await punch().expect(200)).body).toEqual(first.body);
      vi.stubEnv('ATTENDANCE_URL', testUrl);
      await get('/api/attendance/sessions/' + sessionId, otherCookie)
        .set('x-user-id', String(userId))
        .expect(404);
      await post(
        '/api/attendance/check-out?source=CAMERA&sessionId=' + sessionId,
        otherCookie,
      )
        .set('Idempotency-Key', 'other')
        .type('application/octet-stream')
        .send(bytes)
        .expect(404);
      const page = await get(
        root + '?employeeNumber=P5EMP&status=CHECKED_IN&source=MANUAL&limit=1',
        adminCookie,
      ).expect(200);
      expect(page.body.items[0].employee).toMatchObject({
        id: userId,
        employeeNumber: 'P5EMP',
      });
      const logged = await get(
        root + '/sessions/' + sessionId,
        adminCookie,
      ).expect(200);
      expect(logged.body.events[0].location).toMatchObject({
        status: 'CAPTURED',
        latitude: -6.123456,
        longitude: 106.123456,
        accuracyMeters: 25,
        geocodeStatus: 'UNAVAILABLE',
        address: null,
      });
      expect(page.body.items[0].checkedInLocation).toEqual(
        logged.body.events[0].location,
      );
      await post('/api/attendance/check-in?source=MANUAL', userCookie)
        .set('Idempotency-Key', 'http-in')
        .set(
          'X-Attendance-Location',
          JSON.stringify({ status: 'PERMISSION_DENIED' }),
        )
        .type('application/octet-stream')
        .send(bytes)
        .expect(409);
      await post('/api/attendance/check-in?source=MANUAL', userCookie)
        .set('Idempotency-Key', 'bad-location')
        .set('X-Attendance-Location', '{')
        .type('application/octet-stream')
        .send(bytes)
        .expect(400);
      await post('/api/attendance/check-in?source=MANUAL', userCookie)
        .set('Idempotency-Key', 'long-location')
        .set('X-Attendance-Location', 'x'.repeat(513))
        .type('application/octet-stream')
        .send(bytes)
        .expect(400);
      const reviewPath = root + '/evidence/' + eventId + '/review';
      const b = { decision: 'APPROVED', reason: 'Synthetic demonstration' };
      await post(reviewPath, userCookie)
        .set('Idempotency-Key', 'http-review')
        .send(b)
        .expect(403);
      await post(reviewPath, adminCookie)
        .set('Idempotency-Key', 'http-review')
        .send(b)
        .expect(200);
      await get(root + '/evidence/' + eventId + '/reviews', adminCookie).expect(
        200,
      );
      const out = await post(
        '/api/attendance/check-out?source=CAMERA&sessionId=' + sessionId,
        userCookie,
      )
        .set('Idempotency-Key', 'http-out')
        .set(
          'X-Attendance-Location',
          JSON.stringify({ status: 'PERMISSION_DENIED' }),
        )
        .type('application/octet-stream')
        .send(bytes)
        .expect(200);
      expect(out.body.sessionId).toBe(sessionId);
      const completed = await get(
        '/api/attendance/sessions/' + sessionId,
        userCookie,
      ).expect(200);
      expect(completed.body.checkedOutLocation).toMatchObject({
        status: 'PERMISSION_DENIED',
        source: 'IP',
        latitude: null,
        address: null,
        geocodeStatus: 'UNAVAILABLE',
      });
      expect(preparation.calls).toBe(2);
    });
    it('denies expired, revoked and inactive actors, applies role changes, and fails closed on Workforce failure', async () => {
      const change = async (cookie: string, sql: string) =>
        workforceDb.query(
          'UPDATE sessions SET ' + sql + ' WHERE token_hash=?',
          [createHash('sha256').update(cookie.split('=')[1]).digest()],
        );
      const expired = await session(userId);
      await change(expired, 'expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND');
      await punch(expired).expect(401);
      const revoked = await session(userId);
      await change(revoked, 'revoked_at=UTC_TIMESTAMP()');
      await punch(revoked).expect(401);
      await workforceDb.query('UPDATE employees SET is_active=0 WHERE id=?', [
        userId,
      ]);
      await punch().expect(401);
      const history = await get(
        root + '?employeeNumber=P5EMP',
        adminCookie,
      ).expect(200);
      expect(history.body.items[0].employee.isActive).toBe(false);
      await workforceDb.query(
        "UPDATE employees SET role='EMPLOYEE' WHERE id=?",
        [adminId],
      );
      await get(root, adminCookie).expect(403);
      vi.stubEnv('WORKFORCE_URL', 'http://127.0.0.1:1');
      expect((await punch().expect(503)).body.code).toBe(
        'WORKFORCE_UNAVAILABLE',
      );
      expect(preparation.calls).toBe(2);
    });
  },
);
