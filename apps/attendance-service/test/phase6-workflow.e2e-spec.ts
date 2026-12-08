import { randomBytes, createHash } from 'node:crypto';
import { readFile, readdir, utimes } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DataSource, type EntitySubscriberInterface } from 'typeorm';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module.js';
import { serverTls } from '../src/attendance/access.js';
import { EvidencePreparation } from '../src/attendance/evidence.js';
import { PhotoEvidenceService, objectLock } from '../src/evidence/service.js';
import { PrivateStorage } from '../src/evidence/storage.js';
import {
  EvidenceMaintenance,
  metadataEligible,
} from '../src/evidence/maintenance.js';
import { database, allDay, admin, employee } from './phase5-fixtures.js';
import { AttendanceWrites } from '../src/attendance/attendance-writes.js';
import { Scheduling } from '../src/attendance/schedule.js';

const origin = 'https://phase6.example.test';
describe.skipIf(!process.env.PHASE5_TEST_SERVER)(
  'Phase 6 real evidence through the authenticated gateway',
  () => {
    let gateway: NestExpressApplication,
      workforce: NestExpressApplication,
      attendance: NestExpressApplication;
    let workforceDb: DataSource,
      owner: DataSource,
      writer: DataSource,
      maintenance: DataSource;
    let userId: number,
      adminId: number,
      cookie: string,
      hrCookie: string,
      department: number,
      policy: number,
      eventId: number,
      sessionId: number;
    let photo: Buffer, service: PhotoEvidenceService, storage: PrivateStorage;
    const password = randomBytes(24).toString('base64url');
    async function external(name: string) {
      const { AppModule: mod } = (await import(
        new URL(`../../${name}/dist/app.module.js`, import.meta.url).href
      )) as { AppModule: Type<unknown> };
      return Test.createTestingModule({ imports: [mod] }).compile();
    }
    const api = () => request(gateway.getHttpServer());
    const get = (path: string, token = hrCookie) =>
      api()
        .get('/api/' + path)
        .set('Cookie', token);
    const post = (path: string, token = cookie) =>
      api()
        .post('/api/' + path)
        .set('Origin', origin)
        .set('Cookie', token);
    const submit = (
      key: string,
      b = photo,
      token = cookie,
      path = 'attendance/check-in?source=MANUAL',
    ) =>
      post(path, token)
        .set('Idempotency-Key', key)
        .type('application/octet-stream')
        .send(b);
    async function person(number: string, role = 'EMPLOYEE') {
      const { hashPassword } = await import(
        new URL(
          '../../workforce-service/dist/workforce/credentials.js',
          import.meta.url,
        ).href
      );
      const p = await workforceDb.query(
        "INSERT INTO employees(employee_number,full_name,email,password_hash,department_id,role,work_timezone) VALUES (?,?,?,?,?,?,'Asia/Jayapura')",
        [
          number,
          number,
          number + '@example.test',
          await hashPassword(password),
          department,
          role,
        ],
      );
      return Number(p.insertId);
    }
    async function fixtureCookie(id: number) {
      const token = randomBytes(32).toString('base64url');
      await workforceDb.query(
        'INSERT INTO sessions(employee_id,token_hash,expires_at) VALUES (?,?,UTC_TIMESTAMP()+INTERVAL 1 HOUR)',
        [id, createHash('sha256').update(token).digest()],
      );
      return '__Host-wfh_session=' + token;
    }
    async function assign(id: number) {
      await new Scheduling(writer).assign(id, 'Asia/Jayapura', {
        policyVersionId: policy,
        effectiveFrom: '2024-01-01',
      });
    }
    beforeAll(async () => {
      owner = await database(false);
      writer = await database(true);
      maintenance = new DataSource({
        ...(owner.options as Extract<
          typeof owner.options,
          { type: 'mysql' } | { type: 'mariadb' }
        >),
        username: 'attendance_maintenance',
        password: process.env.ATTENDANCE_MAINTENANCE_PASSWORD,
      });
      await maintenance.initialize();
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
      department = (
        await workforceDb.query(
          "INSERT INTO departments(code,name) VALUES ('P6','Synthetic evidence fixtures')",
        )
      ).insertId;
      await workforceDb.query('ALTER TABLE employees AUTO_INCREMENT=200000');
      userId = await person('P6EMP');
      adminId = await person('P6HR', 'HR_ADMIN');
      attendance = (
        await Test.createTestingModule({ imports: [AppModule] }).compile()
      ).createNestApplication<NestExpressApplication>({
        httpsOptions: serverTls(new ConfigService()),
        bodyParser: false,
      });
      attendance.useBodyParser('raw', {
        type: 'application/octet-stream',
        limit: '5mb',
        inflate: false,
      });
      attendance.useBodyParser('json', { limit: '16kb' });
      await attendance.listen(0, '127.0.0.1');
      vi.stubEnv('ATTENDANCE_URL', await attendance.getUrl());
      service = attendance.get(EvidencePreparation) as PhotoEvidenceService;
      gateway = (
        await external('api-gateway')
      ).createNestApplication<NestExpressApplication>({ bodyParser: false });
      const { configureGatewayHttp } = await import(
        new URL('../../api-gateway/dist/http.js', import.meta.url).href
      );
      configureGatewayHttp(gateway);
      await gateway.listen(0, '127.0.0.1');
      const login = async (email: string) => {
        const r = await api()
          .post('/api/auth/login')
          .set('Origin', origin)
          .send({ email, password })
          .expect(200);
        return r.headers['set-cookie'][0].split(';')[0];
      };
      cookie = await login('P6EMP@example.test');
      hrCookie = await login('P6HR@example.test');
      policy = (await new Scheduling(writer).publish({ ...allDay, code: 'P6' }))
        .id;
      await assign(userId);
      photo = await readFile(resolve('test/fixtures/astronaut.png'));
      storage = new PrivateStorage(process.env.EVIDENCE_STORAGE_DIR!);
    }, 30000);
    afterAll(async () => {
      for (const app of [gateway, attendance, workforce]) await app?.close();
      for (const db of [maintenance, owner, writer])
        if (db?.isInitialized) await db.destroy();
      vi.unstubAllEnvs();
    });
    it('rejects invalid, spoofed, oversize and no-face submissions without attendance facts', async () => {
      await submit('invalid', Buffer.from('image/jpeg')).expect(400);
      await submit('large', Buffer.alloc(5242881)).expect(413);
      const blank = await sharp({
        create: { width: 512, height: 512, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer();
      expect((await submit('no-face', blank).expect(400)).body.code).toBe(
        'NO_FACE_DETECTED',
      );
      expect(
        (await get('attendance/history', cookie).expect(200)).body.items,
      ).toEqual([]);
    });
    it('commits actual encrypted manual evidence and replays without another object or inference', async () => {
      const first = await submit('real-in').expect(200);
      eventId = first.body.eventId;
      sessionId = first.body.sessionId;
      const files = await readdir(storage.root, { recursive: true });
      const inference = vi.spyOn(service, 'prepare');
      expect((await submit('real-in').expect(200)).body).toEqual(first.body);
      expect(inference).not.toHaveBeenCalled();
      inference.mockRestore();
      expect(await readdir(storage.root, { recursive: true })).toEqual(files);
      await submit('real-in', await sharp(photo).jpeg().toBuffer()).expect(409);
      const [p] = await owner.query(
        'SELECT * FROM photo_evidence WHERE event_id=?',
        [eventId],
      );
      const object = await storage.read(p.object_key.toString('hex'));
      expect(object.subarray(0, 8).toString()).toBe('WFHEV001');
      await expect(sharp(object).metadata()).rejects.toThrow();
      expect(
        (await get('hr/attendance/evidence/' + eventId).expect(200)).body
          .reviewStatus,
      ).toBe('PENDING');
    });
    it('permits audited HR retrieval, denies employees, and fails closed on audit failure', async () => {
      await get(`hr/attendance/evidence/${eventId}/photo`, cookie).expect(403);
      const r = await get(`hr/attendance/evidence/${eventId}/photo`).expect(
        200,
      );
      expect(r.headers['content-type']).toContain('image/jpeg');
      expect(r.headers['cache-control']).toBe('private, no-store');
      expect((await sharp(r.body).metadata()).format).toBe('jpeg');
      expect(
        (await get(`hr/attendance/evidence/${eventId}/audit`).expect(200)).body
          .items,
      ).toContainEqual(
        expect.objectContaining({
          actorEmployeeId: adminId,
          action: 'PHOTO_ACCESSED',
        }),
      );
      await owner.query(
        "ALTER TABLE evidence_audit ADD CONSTRAINT ck_p6_audit CHECK(action<>'PHOTO_ACCESSED') NOT ENFORCED",
      );
      // Existing audit is retained; enforce failure by a transaction subscriber instead.
      const db = attendance.get(DataSource),
        fail: EntitySubscriberInterface = {
          beforeQuery: (e) => {
            if (e.query.startsWith('INSERT INTO evidence_audit'))
              throw new Error('Injected audit failure');
          },
        };
      db.subscribers.push(fail);
      try {
        await get(`hr/attendance/evidence/${eventId}/photo`).expect(503);
      } finally {
        db.subscribers.splice(db.subscribers.indexOf(fail), 1);
        await owner.query('ALTER TABLE evidence_audit DROP CHECK ck_p6_audit');
      }
    });
    it('fails closed for missing and corrupted objects and refuses new reviews of unreadable evidence', async () => {
      const [p] = await owner.query(
        'SELECT object_key FROM photo_evidence WHERE event_id=?',
        [eventId],
      );
      const id = p.object_key.toString('hex'),
        original = await storage.read(id);
      await storage.delete(id);
      expect(
        (await get(`hr/attendance/evidence/${eventId}/photo`).expect(503)).body
          .code,
      ).toBe('EVIDENCE_MISSING');
      const broken = Buffer.from(original);
      broken[broken.length - 1] ^= 1;
      await storage.put(id, broken);
      expect(
        (await get(`hr/attendance/evidence/${eventId}/photo`).expect(503)).body
          .code,
      ).toBe('EVIDENCE_UNREADABLE');
      await post(`hr/attendance/evidence/${eventId}/review`, hrCookie)
        .set('Idempotency-Key', 'corrupt-review')
        .send({ decision: 'APPROVED', reason: 'Cannot authenticate' })
        .expect(503);
      await storage.delete(id);
      await storage.put(id, original);
    });
    it('preserves final review, checkout pairing, history and authoritative instants', async () => {
      const body = {
        decision: 'REJECTED',
        reason: 'Synthetic review demonstration',
      };
      const review = () =>
        post(`hr/attendance/evidence/${eventId}/review`, hrCookie)
          .set('Idempotency-Key', 'real-review')
          .send(body);
      const first = await review().expect(200);
      expect((await review().expect(200)).body).toEqual(first.body);
      await post(`hr/attendance/evidence/${eventId}/review`, hrCookie)
        .set('Idempotency-Key', 'other-review')
        .send(body)
        .expect(409);
      await submit(
        'real-out',
        photo,
        cookie,
        'attendance/check-out?source=CAMERA&sessionId=' + sessionId,
      ).expect(200);
      const r = await get('attendance/sessions/' + sessionId, cookie).expect(
        200,
      );
      expect(r.body.status).toBe('COMPLETED');
      expect(
        r.body.events.map((p: { reviewStatus: string }) => p.reviewStatus),
      ).toEqual(['REJECTED', null]);
    });
    it('cleans up a rolled-back object and preserves an ambiguous successful commit', async () => {
      const id = await person('P6ROLLBACK');
      await assign(id);
      const token = await fixtureCookie(id);
      const db = attendance.get(DataSource),
        fail: EntitySubscriberInterface = {
          beforeQuery: (e) => {
            if (e.query.startsWith('INSERT INTO attendance_receipts'))
              throw new Error('Injected receipt failure');
          },
        };
      const before = (await readdir(storage.root, { recursive: true }))
        .filter((f) => f.endsWith('.evidence'))
        .sort();
      db.subscribers.push(fail);
      try {
        await submit('rollback', photo, token).expect(503);
      } finally {
        db.subscribers.splice(db.subscribers.indexOf(fail), 1);
      }
      expect(
        (await readdir(storage.root, { recursive: true }))
          .filter((f) => f.endsWith('.evidence'))
          .sort(),
      ).toEqual(before);
      // Simulate lost acknowledgement after a real COMMIT. The server-side row is visible to settlement.
      const original = db.createQueryRunner.bind(db);
      let injected = false;
      const spy = vi
        .spyOn(db, 'createQueryRunner')
        .mockImplementation((mode) => {
          const runner = original(mode),
            commit = runner.commitTransaction.bind(runner);
          runner.commitTransaction = async () => {
            await commit();
            if (!injected) {
              injected = true;
              throw new Error('Lost commit acknowledgement');
            }
          };
          return runner;
        });
      try {
        await submit('ambiguous', photo, token).expect(503);
      } finally {
        spy.mockRestore();
      }
      const replay = await submit('ambiguous', photo, token).expect(200);
      await get(`hr/attendance/evidence/${replay.body.eventId}/photo`).expect(
        200,
      );
    });
    it('coordinates orphan reconciliation with active preparation and retains committed objects', async () => {
      const coordinator = writer.createQueryRunner(),
        id = randomBytes(16).toString('hex');
      await coordinator.query('SELECT GET_LOCK(?,0)', [objectLock(id)]);
      await storage.put(id, Buffer.from('abandoned encrypted fixture'));
      await utimes(join(storage.root, id.slice(0, 2), id + '.evidence'), 0, 0);
      try {
        expect(
          (
            await new EvidenceMaintenance(maintenance, storage).run({
              apply: true,
              batch: 100,
              orphanShard: id.slice(0, 2),
            })
          ).abandonedObjects,
        ).toBe(0);
        expect(await storage.read(id)).toBeTruthy();
      } finally {
        await coordinator.query('SELECT RELEASE_LOCK(?)', [objectLock(id)]);
        await coordinator.release();
      }
      expect(
        (
          await new EvidenceMaintenance(maintenance, storage).run({
            apply: false,
            batch: 100,
            orphanShard: id.slice(0, 2),
          })
        ).abandonedObjects,
      ).toBe(1);
      expect(await storage.read(id)).toBeTruthy();
      expect(
        (
          await new EvidenceMaintenance(maintenance, storage).run({
            apply: true,
            batch: 100,
            orphanShard: id.slice(0, 2),
          })
        ).abandonedObjects,
      ).toBe(1);
      await expect(storage.read(id)).rejects.toThrow();
      await get(`hr/attendance/evidence/${eventId}/photo`).expect(200);
    });
    it('serializes actual identical and conflicting uploads without extra permanent objects', async () => {
      const id = await person('P6CONCURRENT');
      await assign(id);
      const token = await fixtureCookie(id);
      const responses = await Promise.all([
        submit('same', photo, token),
        submit('same', photo, token),
        submit('other', photo, token),
      ]);
      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 200, 409,
      ]);
      expect(responses[0].body).toEqual(responses[1].body);
      const [counts] = await owner.query(
        'SELECT COUNT(p.event_id) n FROM photo_evidence p JOIN attendance_events e ON e.id=p.event_id JOIN attendance_sessions s ON s.id=e.session_id WHERE s.employee_id=?',
        [id],
      );
      expect(Number(counts.n)).toBe(1);
    });
    it('does not commit attendance when cryptographic preparation fails', async () => {
      const id = await person('P6CRYPTOFAIL');
      await assign(id);
      const token = await fixtureCookie(id);
      const internal = service as unknown as {
        crypto: { encrypt: () => Buffer };
      };
      const spy = vi
        .spyOn(internal.crypto, 'encrypt')
        .mockImplementation(() => {
          throw new Error('Injected encryption failure');
        });
      try {
        await submit('crypto-failure', photo, token).expect(503);
      } finally {
        spy.mockRestore();
      }
      expect(
        (await get('attendance/history', token).expect(200)).body.items,
      ).toHaveLength(0);
    });
    it('measures authenticated real processing at concurrency 1, 4, 8 and 12', async () => {
      for (const concurrency of [1, 4, 8, 12]) {
        const users: { token: string }[] = [];
        for (let i = 0; i < 24; i++) {
          const id = await person(`P6B${concurrency}-${i}`);
          await assign(id);
          users.push({ token: await fixtureCookie(id) });
        }
        const timings: Record<string, number[]> = {
          checkIn: [],
          checkOut: [],
          retrieve: [],
        };
        let cursor = 0,
          backpressure = 0,
          clockOrderRetries = 0;
        const start = performance.now(),
          cpu = process.cpuUsage();
        async function attempt(key: string, token: string, path: string) {
          const start = performance.now();
          for (let i = 0; i < 100; i++) {
            const r = await submit(key, photo, token, path);
            if (r.status === 200)
              return { body: r.body, ms: performance.now() - start };
            // A host clock step can temporarily leave MySQL behind the saved check-in.
            // The write rolled back, so retry with the original key and payload.
            if (
              path.startsWith('attendance/check-out?') &&
              r.status === 409 &&
              r.body.code === 'CLOCK_ORDER'
            ) {
              clockOrderRetries++;
              await new Promise((resolve) => setTimeout(resolve, 100));
              continue;
            }
            if (
              ![429, 503].includes(r.status) ||
              !['EVIDENCE_BUSY', 'UPLOAD_BUSY', 'ATTENDANCE_BUSY'].includes(
                r.body.code,
              )
            )
              throw new Error(
                'Benchmark failed: ' + r.status + ' ' + r.body.code,
              );
            backpressure++;
            await new Promise((r) => setTimeout(r, 25));
          }
          throw new Error('Benchmark retry limit');
        }
        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (cursor < users.length) {
              const i = cursor++,
                { token } = users[i];
              const ci = await attempt(
                'bench-in',
                token,
                'attendance/check-in?source=CAMERA',
              );
              timings.checkIn.push(ci.ms);
              const co = await attempt(
                'bench-out',
                token,
                'attendance/check-out?source=MANUAL&sessionId=' +
                  ci.body.sessionId,
              );
              timings.checkOut.push(co.ms);
              expect(
                Temporal.Instant.compare(
                  co.body.submittedAt,
                  ci.body.submittedAt,
                ),
              ).toBeGreaterThanOrEqual(0);
              const t = performance.now();
              await get(
                `hr/attendance/evidence/${co.body.eventId}/photo`,
              ).expect(200);
              timings.retrieve.push(performance.now() - t);
            }
          }),
        );
        const percentiles = Object.fromEntries(
          Object.entries(timings).map(([k, v]) => {
            v.sort((a, b) => a - b);
            return [
              k,
              {
                count: v.length,
                p50: v[Math.floor(v.length * 0.5)],
                p95: v[Math.floor(v.length * 0.95)],
                p99: v[Math.floor(v.length * 0.99)],
              },
            ];
          }),
        );
        console.log(
          'PHASE6_PERFORMANCE ' +
            JSON.stringify({
              concurrency,
              operations: 72,
              completedErrors: 0,
              backpressure,
              clockOrderRetries,
              operationsPerSecond: 72 / ((performance.now() - start) / 1000),
              parentCpuMicroseconds: process.cpuUsage(cpu),
              parentRssBytes: process.memoryUsage().rss,
              percentiles,
            }),
        );
      }
    }, 120000);
    it('denies runtime deletions and maintenance modification of immutable facts', async () => {
      await expect(
        writer.query('DELETE FROM attendance_events WHERE id=0'),
      ).rejects.toThrow();
      await expect(
        maintenance.query(
          'UPDATE attendance_events SET submitted_at=UTC_TIMESTAMP() WHERE id=0',
        ),
      ).rejects.toThrow();
      await expect(
        maintenance.query('SELECT * FROM workforce_5_test.employees'),
      ).rejects.toThrow();
    });
    it('purges expired bytes safely and converges after deletion then failed metadata update', async () => {
      const writes = new AttendanceWrites(writer, service);
      await assign(800001);
      const first = await writes.punch(
        employee(800001),
        'CHECK_IN',
        'retention',
        { source: 'MANUAL' },
        photo,
      );
      await owner.query(
        'UPDATE photo_evidence SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE event_id=?',
        [first.eventId],
      );
      await get(`hr/attendance/evidence/${first.eventId}/photo`).expect(410);
      await expect(
        writes.review(admin, first.eventId, 'expired', {
          decision: 'APPROVED',
          reason: 'Too late',
        }),
      ).rejects.toThrow();
      const [p] = await owner.query(
        'SELECT object_key FROM photo_evidence WHERE event_id=?',
        [first.eventId],
      );
      const job = new EvidenceMaintenance(maintenance, storage),
        fail: EntitySubscriberInterface = {
          beforeQuery: (e) => {
            if (e.query.startsWith('UPDATE photo_evidence'))
              throw new Error('Injected state failure');
          },
        };
      maintenance.subscribers.push(fail);
      try {
        expect((await job.run({ apply: true, batch: 100 })).failures).toBe(1);
      } finally {
        maintenance.subscribers.splice(
          maintenance.subscribers.indexOf(fail),
          1,
        );
      }
      await expect(
        storage.read(p.object_key.toString('hex')),
      ).rejects.toThrow();
      const retried = await job.run({ apply: true, batch: 100 });
      expect(retried.expiredPhotos).toBe(1);
      expect(retried.missingObjects).toBe(1);
      expect(
        (
          await owner.query(
            'SELECT storage_state FROM photo_evidence WHERE event_id=?',
            [first.eventId],
          )
        )[0].storage_state,
      ).toBe('PURGED');
      expect(
        await owner.query('SELECT id FROM attendance_events WHERE id=?', [
          first.eventId,
        ]),
      ).toHaveLength(1);
      expect((await job.run({ apply: true, batch: 100 })).expiredPhotos).toBe(
        0,
      );
    });
    it('keeps metadata for unusually late checkout bytes and retries, then deletes in FK order', async () => {
      await assign(900001);
      const clock = await database(true, 1);
      const runner = clock.createQueryRunner();
      await runner.query('SET timestamp=?', [
        Date.parse('2024-02-29T13:01:02Z') / 1000,
      ]);
      await runner.release();
      const oldWrites = new AttendanceWrites(clock, service);
      let first;
      try {
        first = await oldWrites.punch(
          employee(900001),
          'CHECK_IN',
          'old-in',
          { source: 'MANUAL' },
          photo,
        );
      } finally {
        await clock.destroy();
      }
      const job = new EvidenceMaintenance(maintenance, storage);
      // The check-in photo and receipt are expired; keep its parent long enough to create a supported late checkout.
      const late = await new AttendanceWrites(writer, service).punch(
        employee(900001),
        'CHECK_OUT',
        'late-out',
        { source: 'CAMERA', sessionId: first.sessionId },
        photo,
      );
      await job.run({ apply: true, batch: 1000 });
      expect(
        await owner.query('SELECT id FROM attendance_sessions WHERE id=?', [
          first.sessionId,
        ]),
      ).toHaveLength(1);
      await owner.query(
        'UPDATE photo_evidence SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE event_id=?',
        [late.eventId],
      );
      await job.run({ apply: true, batch: 1000 });
      // The valid checkout receipt still prevents metadata deletion after bytes have gone.
      expect(
        await owner.query('SELECT id FROM attendance_sessions WHERE id=?', [
          first.sessionId,
        ]),
      ).toHaveLength(1);
      await owner.query(
        'UPDATE attendance_receipts SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE result_event_id=?',
        [late.eventId],
      );
      // Earlier disposable benchmark receipts can occupy preceding bounded batches.
      for (let batch = 0; batch < 12; batch++) {
        await job.run({ apply: true, batch: 1000 });
        if (
          !(
            await owner.query('SELECT id FROM attendance_sessions WHERE id=?', [
              first.sessionId,
            ])
          ).length
        )
          break;
      }
      expect(
        await owner.query('SELECT id FROM attendance_sessions WHERE id=?', [
          first.sessionId,
        ]),
      ).toHaveLength(0);
      expect(
        await owner.query(
          'SELECT id FROM shift_assignments WHERE employee_id=900001',
        ),
      ).toHaveLength(1);
    });
    it('retains state on storage deletion failure and serializes purge against a new review', async () => {
      await assign(900002);
      const first = await new AttendanceWrites(writer, service).punch(
        employee(900002),
        'CHECK_IN',
        'purge-race',
        { source: 'MANUAL' },
        photo,
      );
      await owner.query(
        'UPDATE photo_evidence SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE event_id=?',
        [first.eventId],
      );
      const job = new EvidenceMaintenance(maintenance, storage);
      const spy = vi
        .spyOn(storage, 'delete')
        .mockRejectedValue(new Error('Injected disk deletion failure'));
      try {
        expect((await job.run({ apply: true, batch: 1000 })).failures).toBe(1);
      } finally {
        spy.mockRestore();
      }
      expect(
        (
          await owner.query(
            'SELECT storage_state FROM photo_evidence WHERE event_id=?',
            [first.eventId],
          )
        )[0].storage_state,
      ).toBe('STORED');
      const entered = Promise.withResolvers<void>(),
        proceed = Promise.withResolvers<void>(),
        original = storage.delete.bind(storage);
      const pause = vi
        .spyOn(storage, 'delete')
        .mockImplementation(async (id) => {
          entered.resolve();
          await proceed.promise;
          await original(id);
        });
      const purge = job.run({ apply: true, batch: 1000 });
      await entered.promise;
      const review = new AttendanceWrites(writer, service).review(
        admin,
        first.eventId,
        'racing-review',
        { decision: 'APPROVED', reason: 'Expired evidence' },
      );
      const denied = expect(review).rejects.toThrow(/available/);
      proceed.resolve();
      await purge;
      await denied;
      pause.mockRestore();
      expect(
        await owner.query(
          'SELECT event_id FROM evidence_reviews WHERE event_id=?',
          [first.eventId],
        ),
      ).toHaveLength(0);
    });
    it('uses exact UTC photo expiry and local calendar-month eligibility in all supported zones', async () => {
      const [p] = await owner.query(
        "SELECT DATE_FORMAT(CAST('2024-02-29 13:01:02.123456' AS DATETIME(6))+INTERVAL 30 DAY,'%Y-%m-%d %H:%i:%s.%f') expiry, DATE_ADD('2024-02-29',INTERVAL 12 MONTH) leap,DATE_ADD('2023-03-01',INTERVAL 12 MONTH) ordinary",
      );
      expect(p).toEqual({
        expiry: '2024-03-30 13:01:02.123456',
        leap: '2025-02-28',
        ordinary: '2024-03-01',
      });
      const runner = owner.createQueryRunner();
      try {
        for (const [zone, hour] of [
          ['Asia/Jakarta', 17],
          ['Asia/Makassar', 16],
          ['Asia/Jayapura', 15],
        ] as const) {
          for (const [delta, expected] of [
            [-0.000001, 0],
            [0, 1],
          ] as const) {
            await runner.query('SET timestamp=?', [
              Date.parse(`2025-02-27T${hour}:00:00Z`) / 1000 + delta,
            ]);
            const [r] = await runner.query(
              'SELECT (' +
                metadataEligible +
                ") eligible FROM (SELECT '2024-02-29' work_date,? work_timezone) s",
              [zone],
            );
            expect(Number(r.eligible)).toBe(expected);
          }
        }
      } finally {
        await runner.query('SET timestamp=DEFAULT');
        await runner.release();
      }
    });
  },
);
