import { createServer, type Server } from 'node:http';
import type { DataSource } from 'typeorm';
import { LocationService } from '../src/attendance/location.js';
import { AttendanceWrites } from '../src/attendance/attendance-writes.js';
import { AttendanceReads } from '../src/attendance/attendance-reads.js';
import { Scheduling } from '../src/attendance/schedule.js';
import {
  database,
  SyntheticPhoto,
  employee,
  admin,
  bytes,
  allDay,
} from './phase5-fixtures.js';

describe.skipIf(!process.env.PHASE5_TEST_SERVER)(
  'Location writes and reads on disposable TLS MySQL',
  () => {
    let owner: DataSource,
      writer: DataSource,
      server: Server,
      write: AttendanceWrites,
      read: AttendanceReads;
    let calls = 0;
    let mode = 'resolved';
    const locations = new LocationService();
    const photos = new SyntheticPhoto();
    const captured = JSON.stringify({
      status: 'CAPTURED',
      latitude: -6.123456,
      longitude: 106.123456,
      accuracyMeters: 20,
      capturedAt: '2026-12-06T01:02:03.123Z',
    });
    const q = { source: 'MANUAL' };
    beforeAll(async () => {
      owner = await database(false);
      writer = await database(true);
      server = createServer((req, res) => {
        calls++;
        if (req.url?.startsWith('/ip')) {
          expect(req.url).toContain('ip=203.0.113.7');
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              city: 'Jakarta',
              region: 'DKI Jakarta',
              country: 'Indonesia',
              street: 'Must not persist',
              latitude: 99,
            }),
          );
          return;
        }
        expect(req.url).toContain('lat=-6.123456');
        if (mode === 'timeout') return;
        res.writeHead(mode === 'failure' ? 503 : 200, {
          'content-type': 'application/json',
        });
        res.end(
          JSON.stringify(
            mode === 'failure'
              ? { error: 'unavailable' }
              : {
                  display_name:
                    'Jalan Hayam Wuruk, Jakarta (synthetic test address)',
                },
          ),
        );
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('missing test server');
      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv(
        'ATTENDANCE_IP_GEOCODER_URL',
        `http://127.0.0.1:${address.port}/ip`,
      );
      vi.stubEnv(
        'ATTENDANCE_GEOCODER_URL',
        `http://127.0.0.1:${address.port}/reverse`,
      );
      vi.stubEnv('ATTENDANCE_GEOCODER_NAME', 'Synthetic fixture');
      write = new AttendanceWrites(writer, photos, locations);
      read = new AttendanceReads(writer);
      const schedule = new Scheduling(writer);
      const policy = await schedule.publish({ ...allDay, code: 'LOCATION' });
      for (const id of [960001, 960002, 960003])
        await schedule.assign(id, 'Asia/Jakarta', {
          policyVersionId: policy.id,
          effectiveFrom: '2024-01-01',
        });
    });
    afterAll(async () => {
      server?.closeAllConnections();
      await new Promise<void>((resolve) =>
        server ? server.close(() => resolve()) : resolve(),
      );
      await writer?.destroy();
      await owner?.destroy();
      vi.unstubAllEnvs();
    });
    it('atomically stores a human-readable address, freezes it on replay and rejects changed location with the same key', async () => {
      const actor = employee(960001);
      const first = await write.punch(
        actor,
        'CHECK_IN',
        'location-in',
        q,
        bytes,
        captured,
      );
      expect(calls).toBe(1);
      const detail = await read.detail(admin, true, first.sessionId);
      expect(detail.checkedInLocation).toMatchObject({
        status: 'CAPTURED',
        address: 'Jalan Hayam Wuruk, Jakarta (synthetic test address)',
        provider: 'Synthetic fixture',
        geocodeStatus: 'RESOLVED',
      });
      expect(detail.events[0].location).toEqual(detail.checkedInLocation);
      mode = 'failure';
      expect(
        await write.punch(actor, 'CHECK_IN', 'location-in', q, bytes, captured),
      ).toEqual(first);
      expect(calls).toBe(1);
      await expect(
        write.punch(
          actor,
          'CHECK_IN',
          'location-in',
          q,
          bytes,
          JSON.stringify({ status: 'TIMEOUT' }),
        ),
      ).rejects.toThrow(/different input/);
      const out = await write.punch(
        actor,
        'CHECK_OUT',
        'location-out',
        { ...q, sessionId: first.sessionId },
        bytes,
        JSON.stringify({ status: 'PERMISSION_DENIED' }),
      );
      expect(out.sessionId).toBe(first.sessionId);
      expect(calls).toBe(1);
      expect(
        (await read.detail(actor, false, first.sessionId)).checkedOutLocation,
      ).toMatchObject({
        status: 'PERMISSION_DENIED',
        address: null,
        latitude: null,
        geocodeStatus: 'NOT_REQUESTED',
      });
      await expect(
        read.detail(employee(960002), false, first.sessionId),
      ).rejects.toThrow(/not found/);
      await expect(
        writer.query(
          "UPDATE attendance_events SET location_address='replacement' WHERE id=?",
          [first.eventId],
        ),
      ).rejects.toMatchObject({
        driverError: { code: 'ER_TABLEACCESS_DENIED_ERROR' },
      });
    });
    it('stores only an explicitly labeled IP city when browser permission fails', async () => {
      const result = await locations.locate(
        {
          status: 'TIMEOUT',
          latitude: null,
          longitude: null,
          accuracyMeters: null,
          capturedAt: null,
        },
        '203.0.113.7',
      );
      expect(result).toMatchObject({
        source: 'IP',
        status: 'TIMEOUT',
        address: 'Jakarta, DKI Jakarta, Indonesia',
        latitude: null,
        longitude: null,
      });
      expect(JSON.stringify(result)).not.toContain('Must not persist');
    });
    it('succeeds when reverse lookup fails or times out, without fabricated addresses', async () => {
      for (const [id, value] of [
        [960002, 'failure'],
        [960003, 'timeout'],
      ] as const) {
        mode = value;
        const first = await write.punch(
          employee(id),
          'CHECK_IN',
          'fallback',
          q,
          bytes,
          captured,
        );
        expect(
          (await read.detail(employee(id), false, first.sessionId))
            .checkedInLocation,
        ).toMatchObject({
          status: 'CAPTURED',
          address: null,
          geocodeStatus: 'UNAVAILABLE',
        });
      }
    }, 10000);
    it('persists IP fallback city atomically with checkout and replays across an IP change', async () => {
      const actor = employee(960003);
      const [session] = await owner.query(
        'SELECT id FROM attendance_sessions WHERE employee_id=?',
        [actor.id],
      );
      const failure = JSON.stringify({ status: 'TIMEOUT' });
      const first = await write.punch(
        actor,
        'CHECK_OUT',
        'ip-out',
        { ...q, sessionId: session.id },
        bytes,
        failure,
        '203.0.113.7',
      );
      const logged = (await read.detail(actor, false, session.id))
        .checkedOutLocation;
      expect(logged).toMatchObject({
        source: 'IP',
        status: 'TIMEOUT',
        address: 'Jakarta, DKI Jakarta, Indonesia',
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        capturedAt: null,
        geocodeStatus: 'RESOLVED',
      });
      const count = calls;
      expect(
        await write.punch(
          actor,
          'CHECK_OUT',
          'ip-out',
          { ...q, sessionId: session.id },
          bytes,
          failure,
          '203.0.113.8',
        ),
      ).toEqual(first);
      expect(calls).toBe(count);
    });
    it('rolls back location together with the event if receipt creation fails', async () => {
      mode = 'resolved';
      const [row] = await owner.query(
        'SELECT id FROM attendance_sessions WHERE employee_id=960002',
      );
      await owner.query(
        "ALTER TABLE attendance_receipts ADD CONSTRAINT ck_location_test CHECK(request_key<>_binary'location-fail')",
      );
      try {
        await expect(
          write.punch(
            employee(960002),
            'CHECK_OUT',
            'location-fail',
            { ...q, sessionId: row.id },
            bytes,
            captured,
          ),
        ).rejects.toThrow();
        expect(
          await writer.query(
            "SELECT id FROM attendance_events WHERE session_id=? AND event_type='CHECK_OUT'",
            [row.id],
          ),
        ).toEqual([]);
      } finally {
        await owner.query(
          'ALTER TABLE attendance_receipts DROP CHECK ck_location_test',
        );
      }
    });
  },
);
