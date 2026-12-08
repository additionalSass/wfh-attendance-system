import type { DataSource, EntitySubscriberInterface } from 'typeorm';
import { AttendanceWrites } from '../src/attendance/attendance-writes.js';
import {
  AttendanceReads,
  timingColumns,
} from '../src/attendance/attendance-reads.js';
import { Scheduling } from '../src/attendance/schedule.js';
import { transaction } from '../src/attendance/transaction.js';
import { UnavailableEvidence } from '../src/attendance/evidence.js';
import {
  database,
  SyntheticPhoto,
  employee,
  admin,
  bytes,
  allDay,
} from './phase5-fixtures.js';

describe.skipIf(!process.env.PHASE5_TEST_SERVER)(
  'Phase 5 writer transactions on disposable TLS MySQL',
  () => {
    let owner: DataSource, writer: DataSource, clock: DataSource;
    let schedule: Scheduling,
      write: AttendanceWrites,
      timed: AttendanceWrites,
      read: AttendanceReads;
    let always: number, night: number;
    const prep = new SyntheticPhoto();
    const q = { source: 'MANUAL' };
    const assign = (id: number, policyVersionId = always) =>
      schedule.assign(id, 'Asia/Jayapura', {
        policyVersionId,
        effectiveFrom: '2024-01-01',
      });
    const punch = (id: number, key = 'in', service = write) =>
      service.punch(employee(id), 'CHECK_IN', key, q, bytes);
    async function setClock(instant: string) {
      // This pool has one connection. Only the test controls its MySQL session clock.
      await clock.query('SET timestamp=?', [
        Number(Temporal.Instant.from(instant).epochNanoseconds / 1000n) / 1e6,
      ]);
    }
    beforeAll(async () => {
      owner = await database(false);
      writer = await database(true);
      clock = await database(true, 1);
      schedule = new Scheduling(writer);
      write = new AttendanceWrites(writer, prep);
      timed = new AttendanceWrites(clock, prep);
      read = new AttendanceReads(writer);
      always = (await schedule.publish(allDay)).id;
      night = (
        await schedule.publish({
          ...allDay,
          code: 'NIGHT',
          localStart: '22:00:00',
          localEnd: '06:00:00',
        })
      ).id;
    });
    afterAll(async () => {
      await Promise.all([owner, writer, clock].map((db) => db?.destroy()));
    });
    it('unit-checks the production timing expressions against scalar MySQL inputs', async () => {
      const sql = `SELECT ${timingColumns} FROM
        (SELECT CAST('2024-02-29 01:00:00' AS DATETIME(6)) planned_start_utc, ? grace_minutes) s,
        (SELECT 1 id, CAST(? AS DATETIME(6)) submitted_at) ci,
        (SELECT 2 id, CAST(? AS DATETIME(6)) submitted_at) co`;
      for (const [grace, checkIn, punctuality] of [
        [0, '2024-02-29 01:00:00.000000', 'ON_TIME'],
        [0, '2024-02-29 01:00:00.000001', 'LATE'],
        [7, '2024-02-29 01:07:00.000000', 'ON_TIME'],
        [7, '2024-02-29 01:07:00.000001', 'LATE'],
      ] as const) {
        const checkout = checkIn.replace(' 01:', ' 10:');
        const [row] = await writer.query(sql, [grace, checkIn, checkout]);
        expect(row).toEqual({
          status: 'COMPLETED',
          punctuality,
          elapsedMicroseconds: '32400000000',
        });
      }
    });
    it('uses same-day WITA and future WIT for an 08:00–17:00 assignment and freezes recorded sessions', async () => {
      const actor = employee(710);
      const dayPolicy = await schedule.publish({
        ...allDay,
        code: 'LOCAL-WFH',
        localStart: '08:00:00',
        localEnd: '17:00:00',
        endDayOffset: 0,
      });
      const { id } = await schedule.assign(actor.id, 'Asia/Jakarta', {
        policyVersionId: dayPolicy.id,
        effectiveFrom: '2024-02-01',
      });
      const datedSchedule = new Scheduling(clock);
      const current = new AttendanceReads(clock);
      await setClock('2024-02-29T00:05:00.000000Z');
      const wita = {
        workTimezone: 'Asia/Makassar',
        effectiveFrom: '2024-02-29',
        effectiveUntil: '2024-03-01',
      };
      const wit = {
        workTimezone: 'Asia/Jayapura',
        effectiveFrom: '2024-03-01',
        effectiveUntil: '2024-03-02',
      };
      await expect(
        datedSchedule.setTimezone(actor.id + 1, id, wita),
      ).rejects.toThrow(/not found/);
      const first = await datedSchedule.setTimezone(actor.id, id, wita);
      expect(await datedSchedule.setTimezone(actor.id, id, wita)).toEqual(
        first,
      );
      await expect(
        datedSchedule.setTimezone(actor.id, id, {
          ...wita,
          workTimezone: 'Asia/Jayapura',
        }),
      ).rejects.toThrow(/overlap/);
      const future = await datedSchedule.setTimezone(actor.id, id, wit);
      expect(
        (await datedSchedule.timezones(actor.id, id, {})).items,
      ).toMatchObject([wita, wit]);
      expect((await current.current(actor)).shifts).toMatchObject([
        {
          workDate: '2024-02-29',
          workTimezone: 'Asia/Makassar',
          plannedStartUtc: '2024-02-29T00:00:00.000000Z',
          plannedEndUtc: '2024-02-29T09:00:00.000000Z',
        },
      ]);
      const checkIn = {
        ...q,
        workDate: '2024-02-29',
        expectedWorkTimezone: 'Asia/Makassar',
      };
      await expect(
        timed.punch(
          actor,
          'CHECK_IN',
          'stale',
          { ...checkIn, expectedWorkTimezone: 'Asia/Jakarta' },
          bytes,
        ),
      ).rejects.toThrow(/timezone changed/);
      const results = await Promise.all([
        timed.punch(actor, 'CHECK_IN', 'wita', checkIn, bytes),
        timed.punch(actor, 'CHECK_IN', 'wita', checkIn, bytes),
      ]);
      const [arrival] = results;
      expect(results).toEqual([arrival, arrival]);
      await expect(
        datedSchedule.closeTimezone(actor.id, id, first.id, {
          effectiveUntil: '2024-02-29',
        }),
      ).rejects.toThrow(/recorded attendance/);
      await setClock('2024-02-29T09:00:00.000000Z');
      await timed.punch(
        actor,
        'CHECK_OUT',
        'wita-out',
        { ...q, sessionId: arrival.sessionId },
        bytes,
      );
      expect(await read.detail(actor, false, arrival.sessionId)).toMatchObject({
        status: 'COMPLETED',
        punctuality: 'ON_TIME',
        workTimezone: 'Asia/Makassar',
        checkedOutAt: '2024-02-29T09:00:00.000000Z',
      });
      await setClock('2024-02-29T23:05:00.000001Z');
      const next = await timed.punch(
        actor,
        'CHECK_IN',
        'wit',
        { ...q, workDate: '2024-03-01', expectedWorkTimezone: 'Asia/Jayapura' },
        bytes,
      );
      expect(await read.detail(actor, false, next.sessionId)).toMatchObject({
        workTimezone: 'Asia/Jayapura',
        punctuality: 'LATE',
      });
      await setClock('2024-03-01T17:00:00.000000Z');
      expect((await current.current(actor)).shifts).toMatchObject([
        { workDate: '2024-03-02', workTimezone: 'Asia/Jakarta' },
      ]);
      await expect(
        datedSchedule.closeTimezone(actor.id, id, future.id, {
          effectiveUntil: '2024-03-01',
        }),
      ).rejects.toThrow(/past work date/);
      const later = await datedSchedule.setTimezone(actor.id, id, {
        ...wita,
        effectiveFrom: '2024-03-03',
        effectiveUntil: '2024-03-05',
      });
      const excluded = await datedSchedule.setTimezone(actor.id, id, {
        ...wit,
        effectiveFrom: '2024-03-05',
        effectiveUntil: null,
      });
      await datedSchedule.close(actor.id, id, { effectiveUntil: '2024-03-04' });
      const periods = (await datedSchedule.timezones(actor.id, id, {})).items;
      expect(
        periods.find((period) => period.id === later.id)?.effectiveUntil,
      ).toBe('2024-03-04');
      expect(periods.some((period) => period.id === excluded.id)).toBe(false);
    });
    it('clocks out an overnight shift in its original timezone after a temporary period ends', async () => {
      const actor = employee(711);
      const { id } = await schedule.assign(actor.id, 'Asia/Jakarta', {
        policyVersionId: night,
        effectiveFrom: '2024-02-01',
      });
      const datedSchedule = new Scheduling(clock);
      await setClock('2024-02-29T13:05:00.000000Z');
      const period = await datedSchedule.setTimezone(actor.id, id, {
        workTimezone: 'Asia/Jayapura',
        effectiveFrom: '2024-02-29',
      });
      await datedSchedule.closeTimezone(actor.id, id, period.id, {
        effectiveUntil: '2024-03-01',
      });
      const arrival = await timed.punch(
        actor,
        'CHECK_IN',
        'night-travel',
        { ...q, workDate: '2024-02-29' },
        bytes,
      );
      const checkout = { ...q, sessionId: arrival.sessionId };
      await setClock('2024-02-29T13:04:59.000000Z');
      await expect(
        timed.punch(actor, 'CHECK_OUT', 'night-travel-out', checkout, bytes),
      ).rejects.toThrow(/precedes check-in/);
      await setClock('2024-02-29T21:00:00.000000Z');
      const departure = await timed.punch(
        actor,
        'CHECK_OUT',
        'night-travel-out',
        checkout,
        bytes,
      );
      expect(departure.sessionId).toBe(arrival.sessionId);
      expect(
        await read.detail(actor, false, departure.sessionId),
      ).toMatchObject({
        status: 'COMPLETED',
        workDate: '2024-02-29',
        workTimezone: 'Asia/Jayapura',
        plannedEndUtc: departure.submittedAt,
      });
    });
    it('pairs leap-night punches, applies the exact grace boundary, and replays immutable results after rejection', async () => {
      const actor = employee(101);
      await assign(actor.id, night);
      await setClock('2024-02-29T13:05:00.000000Z');
      const first = await timed.punch(
        actor,
        'CHECK_IN',
        'Ab',
        { ...q, workDate: '2024-02-29' },
        bytes,
      );
      expect(first.submittedAt).toBe('2024-02-29T13:05:00.000000Z');
      expect(await read.detail(actor, false, first.sessionId)).toMatchObject({
        status: 'CHECKED_IN',
        punctuality: 'ON_TIME',
        elapsedMicroseconds: null,
      });
      const body = { decision: 'REJECTED', reason: 'Unreadable desk photo' };
      await setClock('2024-02-29T14:10:00.123456Z');
      const decision = await timed.review(admin, first.eventId, 'decide', body);
      expect(decision.decidedAt).toBe('2024-02-29T14:10:00.123456Z');
      expect(await timed.review(admin, first.eventId, 'decide', body)).toEqual(
        decision,
      );
      await expect(
        timed.review(admin, first.eventId, 'other', body),
      ).rejects.toThrow(/final/);
      const calls = prep.calls;
      expect(
        await new AttendanceWrites(clock, new UnavailableEvidence()).punch(
          { ...actor, departmentId: 8 },
          'CHECK_IN',
          'Ab',
          { workDate: '2024-02-29', ...q },
          bytes,
        ),
      ).toEqual(first);
      expect(prep.calls).toBe(calls);
      await setClock('2024-03-01T01:05:00.123456Z');
      const out = await timed.punch(
        actor,
        'CHECK_OUT',
        'Ab',
        { source: 'CAMERA', sessionId: first.sessionId },
        bytes,
      );
      expect(out).toMatchObject({
        sessionId: first.sessionId,
        submittedAt: '2024-03-01T01:05:00.123456Z',
      });
      const detail = await read.detail(
        { ...actor, departmentId: 8 },
        false,
        first.sessionId,
      );
      expect(detail).toMatchObject({
        workDate: '2024-02-29',
        departmentId: 3,
        policyVersionId: night,
        status: 'COMPLETED',
        elapsedMicroseconds: '43200123456',
      });
      expect(
        detail.events.map(
          (p: { reviewStatus: string | null }) => p.reviewStatus,
        ),
      ).toEqual(['REJECTED', null]);
      expect(detail.events[0].expiresAt).toBe('2024-03-30T13:05:00.000000Z');
      await expect(
        timed.review(admin, out.eventId, 'camera', body),
      ).rejects.toThrow(/manual/);
      await expect(
        read.detail(employee(102), false, first.sessionId),
      ).rejects.toThrow(/not found/);
      await expect(
        timed.punch(
          employee(102),
          'CHECK_OUT',
          'x',
          { ...q, sessionId: first.sessionId },
          bytes,
        ),
      ).rejects.toThrow(/not found/);
      await expect(
        timed.review(actor, first.eventId, 'decide', body),
      ).rejects.toThrow(/administrator/);
      await expect(
        timed.punch(
          actor,
          'CHECK_IN',
          'Ab',
          { ...q, workDate: '2024-02-29' },
          bytes,
        ),
      ).resolves.toEqual(first);
      await setClock('2024-03-01T13:05:00.000000Z');
      await expect(
        timed.punch(
          actor,
          'CHECK_IN',
          'Ab',
          { ...q, workDate: '2024-02-29' },
          bytes,
        ),
      ).rejects.toThrow(/window/);
      const monitored = await read.list(admin, true, {
        from: '2024-02-29',
        through: '2024-02-29',
        departmentId: 3,
        status: 'COMPLETED',
        punctuality: 'ON_TIME',
        source: 'MANUAL',
        reviewStatus: 'REJECTED',
      });
      expect(monitored.items).toContainEqual(
        expect.objectContaining({ id: first.sessionId }),
      );
      expect(await read.history(admin, first.eventId)).toEqual({
        items: [decision],
      });
      expect(
        await writer.query(
          'SELECT action FROM evidence_audit WHERE event_id=?',
          [first.eventId],
        ),
      ).toEqual([{ action: 'REVIEW_DECIDED' }]);
    });
    it('distinguishes one microsecond late, nine elapsed hours, and missing check-in', async () => {
      const policy = await schedule.publish({
        ...allDay,
        code: 'NORMAL',
        localStart: '08:00:00',
        localEnd: '17:00:00',
        endDayOffset: 0,
      });
      await assign(102, policy.id);
      await setClock('2024-02-29T23:05:00.000001Z');
      const first = await punch(102, 'in', timed);
      expect(
        await read.detail(employee(102), false, first.sessionId),
      ).toMatchObject({ workDate: '2024-03-01', punctuality: 'LATE' });
      await setClock('2024-02-29T23:05:00.000000Z');
      const out = { ...q, sessionId: first.sessionId };
      await expect(
        timed.punch(employee(102), 'CHECK_OUT', 'out', out, bytes),
      ).rejects.toThrow(/precedes/);
      await setClock('2024-03-01T08:05:00.000001Z');
      await timed.punch(employee(102), 'CHECK_OUT', 'out', out, bytes);
      expect(
        await read.detail(employee(102), false, first.sessionId),
      ).toMatchObject({ elapsedMicroseconds: '32400000000' });
      await expect(
        timed.punch(employee(104), 'CHECK_OUT', 'out', out, bytes),
      ).rejects.toThrow(/not found/);
      const empty = await owner.query(
        `INSERT INTO attendance_sessions
      (assignment_id,employee_id,policy_version_id,work_date,department_id,work_timezone,grace_minutes,planned_start_utc,planned_end_utc)
      SELECT assignment_id,employee_id,policy_version_id,'2024-03-02',department_id,work_timezone,grace_minutes,
      planned_start_utc+INTERVAL 1 DAY,planned_end_utc+INTERVAL 1 DAY FROM attendance_sessions WHERE id=?`,
        [first.sessionId],
      );
      await expect(
        timed.punch(
          employee(102),
          'CHECK_OUT',
          'empty',
          { ...q, sessionId: empty.insertId },
          bytes,
        ),
      ).rejects.toThrow(/no check-in/);
      await expect(punch(10999)).rejects.toThrow(/No assigned shift/);
    });
    it('rechecks the MySQL-assigned event instant across shift end and local midnight', async () => {
      for (const [id, policy, from, to, date] of [
        [
          103,
          night,
          '2024-02-29T20:59:59.999999Z',
          '2024-02-29T21:00:00.000000Z',
          '2024-02-29',
        ],
        [
          104,
          always,
          '2024-02-29T14:59:59.999999Z',
          '2024-02-29T15:00:00.000000Z',
          '2024-02-29',
        ],
      ] as const) {
        await assign(id, policy);
        await setClock(from);
        // Advance only this test connection between occurrence selection and MySQL's event default.
        const boundary: EntitySubscriberInterface = {
          beforeQuery: async (e) => {
            if (e.query.startsWith('INSERT INTO attendance_events'))
              await e.queryRunner.query('SET timestamp=?', [
                Date.parse(to) / 1000,
              ]);
          },
        };
        clock.subscribers.push(boundary);
        try {
          await expect(
            timed.punch(
              employee(id),
              'CHECK_IN',
              'crossing',
              { ...q, workDate: date },
              bytes,
            ),
          ).rejects.toThrow(/open/);
        } finally {
          clock.subscribers.splice(clock.subscribers.indexOf(boundary), 1);
        }
        expect((await read.list(employee(id), false, {})).items).toEqual([]);
      }
    });
    it('pairs a checkout waiting on a concurrent check-in to its explicit session', async () => {
      const a = await assign(107);
      const date = Temporal.Now.plainDateISO('Asia/Jayapura').toString();
      const s = await owner.query(
        `INSERT INTO attendance_sessions
      (assignment_id,employee_id,policy_version_id,work_date,department_id,work_timezone,grace_minutes,planned_start_utc,planned_end_utc)
      VALUES (?,107,?,?,3,'Asia/Jayapura',5,TIMESTAMP(?)-INTERVAL 9 HOUR,TIMESTAMP(?)+INTERVAL 15 HOUR)`,
        [a.id, always, date, date, date],
      );
      const entered = Promise.withResolvers<void>(),
        proceed = Promise.withResolvers<void>();
      const provider = new SyntheticPhoto();
      const prepare = provider.prepare.bind(provider);
      vi.spyOn(provider, 'prepare').mockImplementation(async (b, source) => {
        entered.resolve();
        await proceed.promise;
        return prepare(b, source);
      });
      const first = punch(107, 'in', new AttendanceWrites(writer, provider));
      await entered.promise;
      const out = write.punch(
        employee(107),
        'CHECK_OUT',
        'out',
        { ...q, sessionId: s.insertId },
        bytes,
      );
      proceed.resolve();
      expect((await first).sessionId).toBe((await out).sessionId);
      expect(await read.detail(employee(107), false, s.insertId)).toMatchObject(
        { status: 'COMPLETED' },
      );
    });
    it('serializes identical and different check-in/out keys and retains exactly one photo per punch', async () => {
      for (const id of [105, 106]) {
        await assign(id);
        const keys = id === 105 ? ['A', 'A', 'A'] : ['A', 'a', 'B'];
        const concurrent = await Promise.allSettled(
          keys.map((k) => punch(id, k)),
        );
        const success = concurrent.filter((r) => r.status === 'fulfilled');
        expect(success).toHaveLength(id === 105 ? 3 : 1);
        for (const r of success) expect(r.value).toEqual(success[0].value);
        for (const r of concurrent)
          if (r.status === 'rejected')
            expect(r.reason.message).toMatch(/already recorded/);
        const sessionId = success[0].value.sessionId;
        await expect(
          write.punch(
            employee(id),
            'CHECK_IN',
            'A',
            { source: 'CAMERA' },
            bytes,
          ),
        ).rejects.toThrow(
          id === 105 ? /different input/ : /different input|already recorded/,
        );
        const checkouts = await Promise.allSettled(
          ['x', 'y'].map((k) =>
            write.punch(
              employee(id),
              'CHECK_OUT',
              k,
              { ...q, sessionId },
              bytes,
            ),
          ),
        );
        expect(checkouts.filter((r) => r.status === 'fulfilled')).toHaveLength(
          1,
        );
        expect(
          await writer.query(
            `SELECT COUNT(DISTINCT s.id) sessions,COUNT(e.id) punches,COUNT(p.event_id) photos,COUNT(r.result_event_id) receipts
        FROM attendance_sessions s JOIN attendance_events e ON e.session_id=s.id
        LEFT JOIN photo_evidence p ON p.event_id=e.id LEFT JOIN attendance_receipts r ON r.result_event_id=e.id
        WHERE s.employee_id=?`,
            [id],
          ),
        ).toEqual([
          { sessions: '1', punches: '2', photos: '2', receipts: '2' },
        ]);
      }
    });
    it('rolls back a failed photo insert, a failed receipt insert and closed-provider submissions', async () => {
      await assign(110);
      const actor = employee(110);
      await expect(
        punch(
          110,
          'closed',
          new AttendanceWrites(writer, new UnavailableEvidence()),
        ),
      ).rejects.toThrow(/unavailable/);
      const first = await writer.query(
        'SELECT object_key FROM photo_evidence LIMIT 1',
      );
      const broken = new SyntheticPhoto();
      const genuine = broken.prepare.bind(broken);
      vi.spyOn(broken, 'prepare').mockImplementation(async (b, s) => ({
        ...(await genuine(b, s)),
        objectKey: first[0].object_key,
      }));
      await expect(
        punch(110, 'collision', new AttendanceWrites(writer, broken)),
      ).rejects.toThrow();
      await owner.query(
        `ALTER TABLE attendance_receipts ADD CONSTRAINT ck_test_receipt CHECK (request_key<>_binary'fail-receipt')`,
      );
      try {
        await expect(punch(110, 'fail-receipt')).rejects.toThrow();
        const [p] = await writer.query(
          "SELECT event_id FROM photo_evidence WHERE source='MANUAL' AND expires_at>UTC_TIMESTAMP() ORDER BY event_id DESC LIMIT 1",
        );
        await expect(
          write.review(admin, p.event_id, 'fail-receipt', {
            decision: 'APPROVED',
            reason: 'OK',
          }),
        ).rejects.toThrow();
        expect(
          await writer.query(
            'SELECT event_id FROM evidence_reviews WHERE event_id=?',
            [p.event_id],
          ),
        ).toEqual([]);
        expect(
          await writer.query(
            'SELECT event_id FROM evidence_audit WHERE event_id=?',
            [p.event_id],
          ),
        ).toEqual([]);
      } finally {
        await owner.query(
          'ALTER TABLE attendance_receipts DROP CHECK ck_test_receipt',
        );
      }
      expect((await read.list(actor, false, {})).items).toEqual([]);
      expect(
        await writer.query(
          'SELECT result_event_id FROM attendance_receipts WHERE actor_employee_id=110',
        ),
      ).toEqual([]);
    });
    it('serializes final decisions and resolves one scoped receipt racing on different photos', async () => {
      const body = { decision: 'APPROVED', reason: 'Synthetic approval' };
      const ids: number[] = [];
      for (const id of [120, 121, 122]) {
        await assign(id);
        ids.push((await punch(id)).eventId);
      }
      const same = await Promise.all([
        write.review(admin, ids[0], 'review', body),
        write.review(admin, ids[0], 'review', body),
      ]);
      expect(same[0]).toEqual(same[1]);
      // Both transactions must have written their distinct reviews before either receipt can commit.
      let arrivals = 0;
      const ready = Promise.withResolvers<void>();
      const synchronize: EntitySubscriberInterface = {
        beforeQuery: async (e) => {
          if (e.query.startsWith('INSERT INTO attendance_receipts')) {
            if (++arrivals === 2) ready.resolve();
            await ready.promise;
          }
        },
      };
      writer.subscribers.push(synchronize);
      const race = await Promise.allSettled(
        ids.slice(1).map((id) => write.review(admin, id, 'shared', body)),
      ).finally(() =>
        writer.subscribers.splice(writer.subscribers.indexOf(synchronize), 1),
      );
      expect(arrivals).toBe(2);
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = race.find((r) => r.status === 'rejected')!;
      expect(rejected.reason.message).toMatch(/different input/);
      const pending = (
        await read.pending(admin, { afterId: ids[0] })
      ).items.find((r) => ids.includes(r.id))!;
      const decisions = await Promise.allSettled(
        ['A', 'B'].map((k, i) =>
          write.review({ ...admin, id: admin.id + i }, pending.id, k, {
            ...body,
            decision: i ? 'APPROVED' : 'REJECTED',
          }),
        ),
      );
      expect(decisions.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const [state] = await writer.query(
        `SELECT COUNT(DISTINCT r.event_id) reviews,COUNT(a.id) audits,COUNT(t.result_event_id) receipts FROM evidence_reviews r
      JOIN evidence_audit a USING(event_id) JOIN attendance_receipts t ON t.result_event_id=r.event_id AND t.operation='REVIEW'
      WHERE r.event_id IN (?,?,?)`,
        ids,
      );
      expect(Object.values(state).map(Number)).toEqual([3, 3, 3]);
      await assign(123);
      const purged = await punch(123);
      await writer.query(
        "UPDATE photo_evidence SET storage_state='STAGED',validation_state='FAILED' WHERE event_id=?",
        [purged.eventId],
      );
      await expect(
        write.review(admin, purged.eventId, 'ineligible', body),
      ).rejects.toThrow(/validated/);
    });
    it('serializes first assignments, policy changes and session snapshot creation', async () => {
      const from = '2024-01-02';
      const attempts = await Promise.allSettled([
        assign(150),
        schedule.assign(150, 'Asia/Jakarta', {
          policyVersionId: night,
          effectiveFrom: from,
        }),
      ]);
      expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await schedule.list(150, {})).items).toHaveLength(1);
      const assignment = await assign(151);
      const tomorrow = Temporal.Now.plainDateISO('Asia/Jayapura')
        .add({ days: 1 })
        .toString();
      const [first] = await Promise.all([
        punch(151),
        schedule.close(151, assignment.id, { effectiveUntil: tomorrow }),
      ]);
      const replacement = await schedule.assign(151, 'Asia/Makassar', {
        policyVersionId: night,
        effectiveFrom: tomorrow,
      });
      expect(replacement.id).not.toBe(assignment.id);
      expect(
        await read.detail(employee(151), false, first.sessionId),
      ).toMatchObject({
        assignmentId: assignment.id,
        policyVersionId: always,
        workTimezone: 'Asia/Jayapura',
      });
      await expect(
        schedule.close(151, assignment.id, { effectiveUntil: from }),
      ).rejects.toThrow(/exclude a recorded session/);
      const untouched = await assign(152);
      await expect(
        schedule.close(152, untouched.id, { effectiveUntil: from }),
      ).rejects.toThrow(/future/);
    });
    it('retries a real InnoDB deadlock in a fresh transaction and bounds lock contention', async () => {
      const a = await assign(160),
        b = await assign(161);
      let arrived = 0;
      const barrier = Promise.withResolvers<void>();
      async function compete(first: number, second: number) {
        await transaction(writer, undefined, async (tx) => {
          await tx.query(
            'SELECT id FROM shift_assignments WHERE id=? FOR UPDATE',
            [first],
          );
          if (++arrived === 2) barrier.resolve();
          await barrier.promise;
          await tx.query(
            'SELECT id FROM shift_assignments WHERE id=? FOR UPDATE',
            [second],
          );
        });
      }
      await Promise.all([compete(a.id, b.id), compete(b.id, a.id)]);
      expect(arrived).toBe(3);
      const holder = owner.createQueryRunner();
      try {
        await holder.query("SELECT GET_LOCK('attendance:employee:160',0)");
        await expect(punch(160)).rejects.toThrow(/busy/);
        expect((await read.list(employee(160), false, {})).items).toEqual([]);
      } finally {
        await holder.query("SELECT RELEASE_LOCK('attendance:employee:160')");
        await holder.release();
      }
    }, 15000);
  },
);
