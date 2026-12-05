import { randomBytes } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { Department } from '../src/database/entities/department.entity.js';
import { Employee } from '../src/database/entities/employee.entity.js';
import { PasswordReset } from '../src/database/entities/password-reset.entity.js';
import { Session } from '../src/database/entities/session.entity.js';
import { hashPassword, tokenHash } from '../src/workforce/credentials.js';

const origin = 'https://attendance.example.test';
const suffix = randomBytes(6).toString('hex');
const serviceKey = randomBytes(32).toString('base64url');
const firstPassword = randomBytes(20).toString('base64url');
const nextPassword = randomBytes(20).toString('base64url');
const adminEmail = `admin-${suffix}@example.test`;
const employeeEmail = `employee-${suffix}@example.test`;
const insecureKeys = /password|token|secret|authorization/iu;

describe.skipIf(process.env.WORKFORCE_PHASE4_E2E !== '1')(
  'Gateway and Workforce with MySQL',
  () => {
    let gateway: INestApplication<App>;
    let workforce: INestApplication<App>;
    let db: DataSource;
    let departmentId: number;
    let adminId: number;
    let employeeId: number;
    let adminCookie: string;
    const mail = new Map<string, { link: URL; key: string | null }>();

    async function emailedReset(email: string) {
      const message = await vi.waitFor(() => {
        const received = mail.get(email);
        expect(received).toBeDefined();
        return received!;
      });
      expect(message.link.origin).toBe(origin);
      expect(message.link.pathname).toBe('/reset-password');
      expect(message.link.search).toBe('');
      expect(message.key).toMatch(/^password-reset\/[a-zA-Z0-9_-]{1,128}$/u);
      const token = new URLSearchParams(message.link.hash.slice(1)).get(
        'token',
      );
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(message.key).not.toContain(token);
      mail.delete(email);
      return { token: token!, key: message.key };
    }

    beforeAll(async () => {
      vi.stubEnv('PUBLIC_APP_ORIGIN', origin);
      vi.stubEnv('WORKFORCE_SERVICE_KEY', serviceKey);
      vi.stubEnv('RESEND_API_KEY', 'test-mail-key');
      vi.stubEnv('RESET_EMAIL_FROM', 'workforce@example.test');
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        const outgoing = new Request(url, init);
        if (new URL(outgoing.url).hostname === '127.0.0.1') {
          return realFetch(outgoing);
        }
        expect(outgoing.url).toBe('https://api.resend.com/emails');
        const body = (await outgoing.json()) as {
          to: string[];
          text: string;
        };
        const link = body.text
          .split('\n')
          .find((line) => line.startsWith('https://'));
        mail.set(body.to[0], {
          link: new URL(link!),
          key: outgoing.headers.get('Idempotency-Key'),
        });
        return Response.json({ id: 'test-message' });
      });
      const workforceModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      workforce =
        workforceModule.createNestApplication<INestApplication<App>>();
      await workforce.listen(0, '127.0.0.1');
      db = workforce.get(DataSource);
      vi.stubEnv('WORKFORCE_URL', await workforce.getUrl());

      const gatewayModuleUrl = new URL(
        '../../api-gateway/dist/app.module.js',
        import.meta.url,
      );
      const { AppModule: GatewayModule } = (await import(
        gatewayModuleUrl.href
      )) as { AppModule: Type<unknown> };
      const gatewayModule = await Test.createTestingModule({
        imports: [GatewayModule],
      }).compile();
      gateway = gatewayModule.createNestApplication<INestApplication<App>>();
      await gateway.init();

      const department = await db.manager.insert(Department, {
        code: `E2E-${suffix}`,
        name: 'E2E',
      });
      departmentId = Number(department.identifiers[0].id);
      const admin = await db.manager.insert(Employee, {
        employeeNumber: `ADMIN-${suffix}`,
        fullName: 'Test Admin',
        departmentId,
        email: adminEmail,
        passwordHash: await hashPassword(firstPassword),
        role: 'HR_ADMIN',
        isActive: true,
        workTimezone: 'Asia/Jakarta',
      });
      adminId = Number(admin.identifiers[0].id);
    }, 30_000);

    afterAll(async () => {
      if (employeeId) await db.manager.delete(Employee, employeeId);
      if (adminId) await db.manager.delete(Employee, adminId);
      if (departmentId) await db.manager.delete(Department, departmentId);
      await gateway?.close();
      await workforce?.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    const api = () => request(gateway.getHttpServer());
    const login = (email: string, password = firstPassword) =>
      api()
        .post('/api/auth/login')
        .set('Origin', origin)
        .send({ email, password });
    const me = (cookie: string) =>
      api().get('/api/auth/me').set('Cookie', cookie);
    const create = (body: object) =>
      api()
        .post('/api/employees')
        .set('Origin', origin)
        .set('Cookie', adminCookie)
        .send(body);
    const update = (id: number, body: object) =>
      api()
        .patch(`/api/employees/${id}`)
        .set('Origin', origin)
        .set('Cookie', adminCookie)
        .send(body);
    const resetRequest = (email: string) =>
      api()
        .post('/api/auth/password-reset/request')
        .set('Origin', origin)
        .send({ email });
    const confirmReset = (token: string, password = firstPassword) =>
      api()
        .post('/api/auth/password-reset/confirm')
        .set('Origin', origin)
        .send({ token, password });

    function cookieFrom(headers: Record<string, unknown>) {
      const cookies = headers['set-cookie'] as string[];
      expect(cookies[0]).toMatch(/^__Host-wfh_session=[A-Za-z0-9_-]{43};/u);
      expect(cookies[0]).toContain('HttpOnly');
      expect(cookies[0]).toContain('Secure');
      expect(cookies[0]).toContain('SameSite=Strict');
      expect(cookies[0]).toContain('Path=/');
      expect(cookies[0]).not.toContain('Domain=');
      return cookies[0].split(';')[0];
    }

    function safeIdentity(
      body: Record<string, unknown>,
      id: number,
      role: string,
    ) {
      expect(body).toMatchObject({ id, role });
      expect(Object.keys(body)).toEqual(
        expect.not.arrayContaining([expect.stringMatching(insecureKeys)]),
      );
      expect(JSON.stringify(body)).not.toContain(firstPassword);
      expect(JSON.stringify(body)).not.toContain(nextPassword);
    }

    it('requires service authentication, browser origin, and a valid session', async () => {
      await request(workforce.getHttpServer())
        .post('/internal/auth/login')
        .send({ email: adminEmail, password: firstPassword })
        .expect(403);
      await api()
        .post('/api/auth/login')
        .send({ email: adminEmail, password: firstPassword })
        .expect(403);
      await api()
        .post('/api/auth/login')
        .set('Origin', 'https://wrong.example.test')
        .send({ email: adminEmail, password: firstPassword })
        .expect(403);
      await api()
        .post('/api/auth/login')
        .set('Origin', origin)
        .type('text')
        .send('ignored')
        .expect(415);
      await api()
        .post('/api/auth/login')
        .set('Origin', origin)
        .type('json')
        .send(`{"password":"${firstPassword}" broken}`)
        .expect(400, {
          statusCode: 400,
          message: 'Invalid request',
        });
      await api()
        .get('/api/employees')
        .set('x-user-id', String(adminId))
        .set('x-user-role', 'HR_ADMIN')
        .set('x-workforce-service-key', serviceKey)
        .expect(401);

      await api().get('/api/auth/me').expect(401);
      const bad = await login(adminEmail, 'wrong').expect(401);
      const unknown = await login(`absent-${suffix}@example.test`).expect(401);
      expect(bad.body).toEqual(unknown.body);
      const success = await login(adminEmail.toUpperCase())
        .expect(200)
        .expect('Cache-Control', 'no-store');
      adminCookie = cookieFrom(success.headers);
      safeIdentity(
        success.body as Record<string, unknown>,
        adminId,
        'HR_ADMIN',
      );
      const token = adminCookie.split('=')[1];
      const session = await db.manager.findOneByOrFail(Session, {
        tokenHash: tokenHash(token),
      });
      expect(session.employeeId).toBe(adminId);
      const self = await me(adminCookie).expect(200);
      safeIdentity(self.body as Record<string, unknown>, adminId, 'HR_ADMIN');

      const expired = await login(adminEmail).expect(200);
      const expiredCookie = cookieFrom(expired.headers);
      await db.manager.update(
        Session,
        { tokenHash: tokenHash(expiredCookie.split('=')[1]) },
        { expiresAt: new Date(Date.now() - 1) },
      );
      await me(expiredCookie).expect(401);
      const extra = await login(adminEmail).expect(200);
      const extraCookie = cookieFrom(extra.headers);
      await api()
        .post('/api/auth/logout')
        .set('Origin', origin)
        .set('Cookie', extraCookie)
        .send({})
        .expect(204)
        .expect('Set-Cookie', /__Host-wfh_session=;/u);
      await me(extraCookie).expect(401);
      await api()
        .post('/api/auth/logout')
        .set('Origin', origin)
        .set('Cookie', extraCookie)
        .send({})
        .expect(204);
      await me(adminCookie).expect(200);
    });

    it('manages employee data and validates write inputs and references', async () => {
      const draft = {
        employeeNumber: `000-${suffix}`,
        email: employeeEmail,
        fullName: 'Test Employee',
        departmentId,
        workTimezone: 'Asia/Makassar',
      };
      await create({ ...draft, role: 'HR_ADMIN' }).expect(403);
      await create({ ...draft, employeeNumber: 'bad number' }).expect(400);
      await create({ ...draft, email: 'invalid' }).expect(400);
      await create({ ...draft, workTimezone: 'UTC' }).expect(400);
      await create({ ...draft, departmentId: 4_294_967_295 }).expect(400);
      await create({ ...draft, isActive: null }).expect(400);
      await create({ ...draft, role: 'MANAGER' }).expect(400);
      await create({ ...draft, password: firstPassword }).expect(400);
      const created = await create(draft).expect(201);
      employeeId = (created.body as { id: number }).id;
      safeIdentity(
        created.body as Record<string, unknown>,
        employeeId,
        'EMPLOYEE',
      );
      await create({ ...draft, email: `other-${suffix}@example.test` }).expect(
        409,
      );
      await create({
        ...draft,
        employeeNumber: `01-${suffix}`,
        email: employeeEmail.toUpperCase(),
      }).expect(409);
      await update(employeeId, { email: adminEmail }).expect(409);
      await update(adminId, { role: 'EMPLOYEE' }).expect(403);
      await update(adminId, { isActive: false }).expect(403);
      await update(employeeId, {
        fullName: 'Updated Employee',
        workTimezone: 'Asia/Jayapura',
      }).expect(200);
      const found = await api()
        .get(`/api/employees/${employeeId}`)
        .set('Cookie', adminCookie)
        .expect(200);
      safeIdentity(
        found.body as Record<string, unknown>,
        employeeId,
        'EMPLOYEE',
      );
      expect(found.body).toMatchObject({
        fullName: 'Updated Employee',
        workTimezone: 'Asia/Jayapura',
      });
      await api()
        .get('/api/employees/4294967295')
        .set('Cookie', adminCookie)
        .expect(404);
      await api()
        .get('/api/employees?limit=101')
        .set('Cookie', adminCookie)
        .expect(400);
      const list = await api()
        .get(`/api/employees?afterId=${employeeId - 1}&limit=1`)
        .set('Cookie', adminCookie)
        .expect(200);
      const { items } = list.body as { items: Record<string, unknown>[] };
      safeIdentity(items[0], employeeId, 'EMPLOYEE');
      const departments = await api()
        .get('/api/departments')
        .set('Cookie', adminCookie)
        .expect(200);
      expect(departments.body).toContainEqual({
        id: departmentId,
        code: `E2E-${suffix}`,
        name: 'E2E',
      });
    });

    it('resets passwords by email, requires the current role, and revokes changed accounts', async () => {
      await login(employeeEmail).expect(401);
      await resetRequest(`absent-${suffix}@example.test`).expect(202, '');
      await resetRequest(employeeEmail).expect(202, '');
      const { token, key } = await emailedReset(employeeEmail);
      const stored = await db.manager.findOneByOrFail(PasswordReset, {
        tokenHash: tokenHash(token),
      });
      expect(stored.employeeId).toBe(employeeId);
      await confirmReset(token, 'too short').expect(400);
      const results = await Promise.all([
        confirmReset(token),
        confirmReset(token),
      ]);
      expect(
        results.map(({ status }) => status).sort((left, right) => left - right),
      ).toEqual([204, 400]);
      const employeeCookie = cookieFrom(
        (await login(employeeEmail).expect(200)).headers,
      );
      const self = await me(employeeCookie).expect(200);
      safeIdentity(
        self.body as Record<string, unknown>,
        employeeId,
        'EMPLOYEE',
      );
      await api()
        .get('/api/employees')
        .set('Cookie', employeeCookie)
        .set('x-user-id', String(adminId))
        .set('x-user-role', 'HR_ADMIN')
        .set('Authorization', `Bearer ${adminCookie.split('=')[1]}`)
        .expect(403);
      await api()
        .post('/api/employees')
        .set('Cookie', employeeCookie)
        .set('Origin', origin)
        .send({})
        .expect(403);

      await api()
        .get('/api/departments')
        .set('Cookie', employeeCookie)
        .expect(403);
      await api()
        .get(`/api/employees/${employeeId}`)
        .set('Cookie', employeeCookie)
        .expect(403);
      await api()
        .patch(`/api/employees/${employeeId}`)
        .set('Origin', origin)
        .set('Cookie', employeeCookie)
        .send({ role: 'HR_ADMIN' })
        .expect(403);
      await api()
        .delete(`/api/employees/${employeeId}`)
        .set('Origin', origin)
        .set('Cookie', employeeCookie)
        .expect(403);

      await resetRequest(employeeEmail).expect(202);
      const { token: secondToken, key: secondKey } =
        await emailedReset(employeeEmail);
      expect(secondKey).not.toBe(key);
      await confirmReset(secondToken, nextPassword).expect(204);
      await me(employeeCookie).expect(401);
      await login(employeeEmail).expect(401);
      const newPasswordCookie = cookieFrom(
        (await login(employeeEmail, nextPassword).expect(200)).headers,
      );

      await update(employeeId, { role: 'HR_ADMIN' }).expect(200);
      await me(newPasswordCookie).expect(401);
      const promotedCookie = cookieFrom(
        (await login(employeeEmail, nextPassword).expect(200)).headers,
      );
      await api()
        .get('/api/employees')
        .set('Cookie', promotedCookie)
        .expect(200);
      await update(employeeId, { role: 'EMPLOYEE' }).expect(200);
      await api()
        .delete(`/api/employees/${employeeId}`)
        .set('Origin', origin)
        .set('Cookie', adminCookie)
        .expect(204);
      const inactive = await api()
        .get(`/api/employees/${employeeId}`)
        .set('Cookie', adminCookie)
        .expect(200);
      expect(inactive.body).toMatchObject({ id: employeeId, isActive: false });
      await me(promotedCookie).expect(401);
      await login(employeeEmail, nextPassword).expect(401);
      await update(employeeId, { isActive: true }).expect(200);
      await me(promotedCookie).expect(401);

      const reactivated = cookieFrom(
        (await login(employeeEmail, nextPassword).expect(200)).headers,
      );
      const changedEmail = `updated-${suffix}@example.test`;
      await update(employeeId, { email: changedEmail }).expect(200);
      await me(reactivated).expect(401);
      await login(changedEmail, nextPassword).expect(401);
      await resetRequest(changedEmail).expect(202);
      const { token: expired } = await emailedReset(changedEmail);
      await db.manager.update(
        PasswordReset,
        { employeeId },
        { expiresAt: new Date(Date.now() - 1) },
      );
      await confirmReset(expired).expect(400);
    }, 20_000);
  },
);
