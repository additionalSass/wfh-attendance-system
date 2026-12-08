import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource, type QueryRunner } from 'typeorm';
import { createDatabaseOptions } from '../src/database/database.config.js';
import { AttendanceEvent } from '../src/database/entities/evidence.entity.js';
import { AttendanceSession } from '../src/database/entities/schedule.entity.js';

const server = process.env.ATTENDANCE_SCHEMA_TEST_SERVER;
const migration = 'AttendanceFoundation1796428802000';
const locationMigration = 'AddAttendanceLocation1796428803000';
const timezoneMigration = 'AddAssignmentTimezones1796428804000';
// Synthetic metadata only. Instants with six fractional digits stay in SQL form.
const policy = {
  id: 1,
  code: 'NIGHT',
  version: 1,
  local_start: '22:00',
  local_end: '06:00',
  end_day_offset: 1,
  grace_minutes: 5,
};
const assignment = {
  id: 1,
  employee_id: 4294967295,
  policy_version_id: 1,
  work_timezone: 'Asia/Jayapura',
  effective_from: '2024-01-01',
};
const session = {
  id: 1,
  assignment_id: 1,
  employee_id: assignment.employee_id,
  policy_version_id: 1,
  work_date: '2024-02-29',
  department_id: 3,
  work_timezone: assignment.work_timezone,
  grace_minutes: 5,
  planned_start_utc: '2024-02-29 13:00:00',
  planned_end_utc: '2024-02-29 21:00:00',
};
const event = {
  id: 1,
  session_id: 1,
  event_type: 'CHECK_IN',
  submitted_at: '2024-02-29 13:01:02.123456',
};
const photo = {
  event_id: 1,
  object_key: Buffer.alloc(16, 1),
  source: 'MANUAL',
  media_type: 'image/jpeg',
  byte_size: 2048,
  width_px: 320,
  height_px: 240,
  expires_at: '2024-03-30 13:01:02.123456',
};
const review = {
  event_id: 1,
  reviewer_employee_id: 9,
  decision: 'REJECTED',
  reason: 'Synthetic decision',
};
const receipt = {
  actor_employee_id: assignment.employee_id,
  operation: 'CHECK_IN',
  request_key: Buffer.from('key'),
  payload_fingerprint: createHash('sha256').update('fixture').digest(),
  result_event_id: 1,
  expires_at: '2024-03-01 13:01:02',
};
const audit = { event_id: 1, actor_employee_id: 9, action: 'REVIEW_DECIDED' };

describe.skipIf(!server)(
  'Attendance foundation on disposable TLS MySQL 8.4',
  () => {
    let db: DataSource;
    let tx: QueryRunner;

    function insert(table: string, row: object) {
      const fields = Object.entries(row);
      const assignments = fields.map(() => '?? = ?').join(', ');
      return tx.query(`INSERT INTO ?? SET ${assignments}`, [
        table,
        ...fields.flat(),
      ]);
    }

    beforeAll(async () => {
      expect(process.env.ATTENDANCE_DB_NAME).toBe('attendance_4b_test');
      db = new DataSource(createDatabaseOptions(new ConfigService()));
      await db.initialize();
      const [target] =
        await db.query(`SELECT DATABASE() AS db, CURRENT_USER() AS account,
      @@server_uuid AS uuid, VERSION() AS version, @@session.time_zone AS tz, @@sql_mode AS modes`);
      expect(target).toMatchObject({
        db: 'attendance_4b_test',
        account: 'attendance_4b_test@%',
        uuid: server,
        version: expect.stringMatching(/^8\.4\./),
        tz: '+00:00',
        modes: expect.stringMatching(/STRICT/),
      });
      expect(
        (await db.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'"))[0].Value,
      ).toBeTruthy();
      expect(await db.query('SHOW TABLES')).toEqual([]);
      expect((await db.runMigrations()).map((m) => m.name)).toEqual([
        migration,
        locationMigration,
        timezoneMigration,
      ]);
      expect(await db.runMigrations()).toEqual([]);
      // Exercise an upgrade from the actual old schema with a retained event/receipt.
      await db.undoLastMigration();
      await db.undoLastMigration();
      await db.query(
        "INSERT INTO shift_policy_versions VALUES (901,'LEGACY',1,'08:00','17:00',0,5)",
      );
      await db.query(
        "INSERT INTO shift_assignments VALUES (901,901,901,'Asia/Jakarta','2024-01-01',NULL)",
      );
      await db.query(
        "INSERT INTO attendance_sessions VALUES (901,901,901,901,'2024-02-29',1,'Asia/Jakarta',5,'2024-02-29 01:00','2024-02-29 10:00')",
      );
      await db.query(
        "INSERT INTO attendance_events (id,session_id,event_type,submitted_at) VALUES (901,901,'CHECK_IN','2024-02-29 01:01:02.123456')",
      );
      await db.query(
        "INSERT INTO attendance_receipts VALUES (901,'CHECK_IN',_binary'legacy',?,901,'2024-03-01 01:01:02')",
        [receipt.payload_fingerprint],
      );
      expect((await db.runMigrations()).map((m) => m.name)).toEqual([
        locationMigration,
        timezoneMigration,
      ]);
      expect(
        await db.query('SELECT * FROM shift_assignment_timezones'),
      ).toEqual([]);
      expect(
        await db.query(
          'SELECT work_timezone FROM attendance_sessions WHERE id=901',
        ),
      ).toEqual([{ work_timezone: 'Asia/Jakarta' }]);
      expect(
        await db.query(
          "SELECT location_status,geocode_status,DATE_FORMAT(submitted_at,'%f') micros FROM attendance_events WHERE id=901",
        ),
      ).toEqual([
        {
          location_status: 'NOT_PROVIDED',
          geocode_status: 'NOT_REQUESTED',
          micros: '123456',
        },
      ]);
      expect(
        (
          await db.query(
            'SELECT payload_fingerprint FROM attendance_receipts WHERE actor_employee_id=901',
          )
        )[0].payload_fingerprint,
      ).toEqual(receipt.payload_fingerprint);
      await db.undoLastMigration();
      await db.undoLastMigration();
      expect(
        (await db.query('SELECT id FROM attendance_events WHERE id=901'))[0].id,
      ).toBe(901);
      await db.undoLastMigration();
      expect(
        (await db.query('SHOW TABLES')).map((r: object) => Object.values(r)[0]),
      ).toEqual(['migrations']);
      expect(await db.query('SELECT name FROM migrations')).toEqual([]);
      expect((await db.runMigrations()).map((m) => m.name)).toEqual([
        migration,
        locationMigration,
        timezoneMigration,
      ]);
    }, 60_000);
    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    beforeEach(async () => {
      tx = db.createQueryRunner();
      await tx.startTransaction();
      await insert('shift_policy_versions', policy);
      await insert('shift_assignments', assignment);
      await insert('attendance_sessions', session);
      await insert('attendance_events', event);
      await insert('photo_evidence', photo);
    });
    afterEach(async () => {
      if (tx?.isTransactionActive) await tx.rollbackTransaction();
      await tx?.release();
    });

    it('matches the registered entities after up/down/up', async () => {
      expect(db.entityMetadatas).toHaveLength(9);
      expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual(
        [],
      );
      expect(await tx.query('SELECT name FROM migrations')).toEqual([
        { name: migration },
        { name: locationMigration },
        { name: timezoneMigration },
      ]);
    });

    it('accepts a captured location with a resolved address', async () => {
      await tx.query(
        "UPDATE attendance_events SET location_status='CAPTURED',location_source='BROWSER',latitude=-6.123456,longitude=106.123456,accuracy_meters=12.345,location_captured_at='2026-12-06 01:00:00.123',geocode_status='RESOLVED',location_address='Synthetic address',geocode_provider='test' WHERE id=1",
      );
      const row = await tx.manager.findOneByOrFail(AttendanceEvent, { id: 1 });
      expect(row.latitude).toBe('-6.123456');
      expect(row.locationCapturedAt?.toISOString()).toBe(
        '2026-12-06T01:00:00.123Z',
      );
      expect(row.locationAddress).toBe('Synthetic address');
    });
    it.each([
      "location_status='CAPTURED'",
      'latitude=1',
      "location_address='forged'",
      "geocode_status='RESOLVED'",
      "geocode_provider='unexpected'",
      "location_status='CAPTURED',location_source='BROWSER',latitude=91,longitude=1,accuracy_meters=1,location_captured_at=NOW(),geocode_status='UNAVAILABLE'",
      "location_status='CAPTURED',location_source='BROWSER',latitude=1,longitude=181,accuracy_meters=1,location_captured_at=NOW(),geocode_status='UNAVAILABLE'",
      "location_status='CAPTURED',location_source='BROWSER',latitude=1,longitude=1,accuracy_meters=-1,location_captured_at=NOW(),geocode_status='UNAVAILABLE'",
      "location_status='CAPTURED',location_source='BROWSER',latitude=1,longitude=1,accuracy_meters=1,location_captured_at=NOW(),geocode_status='RESOLVED',location_address=' ',geocode_provider='test'",
    ])('rejects inconsistent location metadata: %s', async (change) => {
      await expect(
        tx.query('UPDATE attendance_events SET ' + change + ' WHERE id=1'),
      ).rejects.toMatchObject({
        driverError: { code: 'ER_CHECK_CONSTRAINT_VIOLATED' },
      });
    });

    it('preserves the local start date, UTC instants, microseconds and Workforce IDs across a WIT overnight checkout', async () => {
      expect(new Date('2024-02-29T00:00:00Z').getTimezoneOffset()).not.toBe(0);
      const occurrence = await tx.manager.findOneByOrFail(AttendanceSession, {
        id: 1,
      });
      expect(occurrence.workDate).toBe('2024-02-29');
      expect(occurrence.workTimezone).toBe('Asia/Jayapura');
      expect(JSON.parse(JSON.stringify(occurrence.employeeId))).toBe(
        4294967295,
      );
      expect(occurrence.plannedStartUtc.toISOString()).toBe(
        '2024-02-29T13:00:00.000Z',
      );
      expect(occurrence.plannedEndUtc.toISOString()).toBe(
        '2024-02-29T21:00:00.000Z',
      );
      await tx.query(
        `INSERT INTO attendance_events (id,session_id,event_type,submitted_at) VALUES (2,1,'CHECK_OUT','2024-02-29 21:00:00.654321')`,
      );
      await expect(
        tx.query(
          "INSERT INTO attendance_events (session_id,event_type) VALUES (1,'CHECK_OUT')",
        ),
      ).rejects.toMatchObject({ driverError: { code: 'ER_DUP_ENTRY' } });
      await expect(
        insert('photo_evidence', { ...photo, event_id: 2 }),
      ).rejects.toMatchObject({ driverError: { code: 'ER_DUP_ENTRY' } });
      await insert('photo_evidence', {
        ...photo,
        event_id: 2,
        object_key: Buffer.alloc(16, 2),
        source: 'CAMERA',
      });
      const [times] =
        await tx.query(`SELECT DATE_FORMAT(i.submitted_at,'%T.%f') AS start_time,
      TIMESTAMPDIFF(MICROSECOND,i.submitted_at,o.submitted_at) AS elapsed
      FROM attendance_events i JOIN attendance_events o ON o.session_id=i.session_id
      WHERE i.event_type='CHECK_IN' AND o.event_type='CHECK_OUT'`);
      expect(times.start_time).toBe('13:01:02.123456');
      expect(String(times.elapsed)).toBe('28738530865');
      const punch = await tx.manager.findOneByOrFail(AttendanceEvent, {
        id: 2,
      });
      expect(punch.submittedAt.toISOString()).toBe('2024-02-29T21:00:00.654Z');
      const localDate = new Intl.DateTimeFormat('sv-SE', {
        timeZone: occurrence.workTimezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      expect(localDate.format(punch.submittedAt)).toBe('2024-03-01');
    });

    it('keeps snapshots across a new policy version, assignment and department', async () => {
      await tx.query(
        "UPDATE shift_assignments SET effective_until='2024-03-01' WHERE id=1",
      );
      await tx.query(
        "INSERT INTO shift_policy_versions VALUES (2,'NIGHT',2,'08:00','17:00',0,10)",
      );
      await tx.query(
        "INSERT INTO shift_assignments VALUES (2,4294967295,2,'Asia/Makassar','2024-03-01',NULL)",
      );
      await tx.manager.insert(AttendanceSession, {
        assignmentId: 2,
        employeeId: 4294967295,
        policyVersionId: 2,
        workDate: '2024-03-01',
        departmentId: 4,
        workTimezone: 'Asia/Makassar',
        graceMinutes: 10,
        plannedStartUtc: new Date('2024-03-01T00:00:00Z'),
        plannedEndUtc: new Date('2024-03-01T09:00:00Z'),
      });
      expect(
        (
          await tx.manager.findOneByOrFail(AttendanceSession, {
            workDate: '2024-03-01',
          })
        ).plannedEndUtc.toISOString(),
      ).toBe('2024-03-01T09:00:00.000Z');
      expect(
        await tx.manager.findOneByOrFail(AttendanceSession, { id: 1 }),
      ).toMatchObject({
        assignmentId: 1,
        policyVersionId: 1,
        departmentId: 3,
        workTimezone: 'Asia/Jayapura',
        graceMinutes: 5,
        plannedEndUtc: new Date('2024-02-29T21:00:00Z'),
      });
      await tx.query(
        "INSERT INTO shift_assignments VALUES (3,10,2,'Asia/Jakarta','2024-03-01',NULL)",
      );
      await tx.query(
        "INSERT INTO shift_policy_versions VALUES (3,'ALLDAY',1,'08:00','08:00',1,0)",
      );
    });

    it('uses server time on insert and preserves original events and final decisions across photo purge', async () => {
      const since = await tx.query('SELECT UTC_TIMESTAMP(6) AS t');
      await tx.manager.insert(AttendanceEvent, {
        sessionId: 1,
        eventType: 'CHECK_OUT',
        submittedAt: new Date(0),
      });
      const checkout = await tx.manager.findOneByOrFail(AttendanceEvent, {
        sessionId: 1,
        eventType: 'CHECK_OUT',
      });
      expect(checkout.submittedAt.getTime()).toBeGreaterThanOrEqual(
        since[0].t.getTime(),
      );
      await insert('evidence_reviews', review);
      await insert('evidence_audit', audit);
      await insert('attendance_receipts', receipt);
      await tx.query(
        "UPDATE photo_evidence SET storage_state='PURGED' WHERE event_id=1",
      );
      expect(
        await tx.query(`SELECT p.source, p.validation_state, p.storage_state, p.key_id, r.decision,
      DATE_FORMAT(e.submitted_at,'%T.%f') AS punch, IF(r.decided_at > e.submitted_at, 'yes', 'no') AS later
      FROM photo_evidence p JOIN evidence_reviews r USING(event_id) JOIN attendance_events e ON e.id=p.event_id`),
      ).toEqual([
        {
          source: 'MANUAL',
          validation_state: 'PENDING',
          storage_state: 'PURGED',
          key_id: null,
          decision: 'REJECTED',
          punch: '13:01:02.123456',
          later: 'yes',
        },
      ]);
    });

    it('anchors photo expiry to the punch and metadata expiry to 12 calendar months from work date', async () => {
      expect(
        await tx.query(`SELECT DATE_FORMAT(e.submitted_at + INTERVAL 30 DAY, '%Y-%m-%d %T.%f') AS expected_expiry, DATE_FORMAT(expires_at,'%Y-%m-%d %T.%f') AS photo_expiry,
      DATE_FORMAT(DATE_ADD(work_date, INTERVAL 12 MONTH),'%Y-%m-%d') AS metadata_expiry
      FROM photo_evidence p JOIN attendance_events e ON e.id=p.event_id JOIN attendance_sessions s ON s.id=e.session_id`),
      ).toEqual([
        {
          expected_expiry: photo.expires_at,
          photo_expiry: '2024-03-30 13:01:02.123456',
          metadata_expiry: '2025-02-28',
        },
      ]);
      expect(
        await tx.query(
          "SELECT DATE_FORMAT('2023-03-01' + INTERVAL 12 MONTH,'%Y-%m-%d') AS expiry",
        ),
      ).toEqual([{ expiry: '2024-03-01' }]);
    });

    const duplicate = 'ER_DUP_ENTRY';
    const check = 'ER_CHECK_CONSTRAINT_VIOLATED';
    const parent = 'ER_NO_REFERENCED_ROW_2';
    const child = 'ER_ROW_IS_REFERENCED_2';
    const invalidEnum = 'WARN_DATA_TRUNCATED';
    const invalidInserts: [string, string, object, string][] = [
      [
        'duplicate policy version',
        'shift_policy_versions',
        { ...policy, id: 2 },
        duplicate,
      ],
      [
        'duplicate assignment date',
        'shift_assignments',
        { ...assignment, id: 2 },
        duplicate,
      ],
      [
        'unknown assignment policy',
        'shift_assignments',
        { ...assignment, id: 2, employee_id: 5, policy_version_id: 99 },
        parent,
      ],
      [
        'duplicate work date',
        'attendance_sessions',
        { ...session, id: 2 },
        duplicate,
      ],
      [
        'wrong assignment employee',
        'attendance_sessions',
        { ...session, id: 2, employee_id: 9 },
        parent,
      ],
      [
        'wrong assignment version',
        'attendance_sessions',
        { ...session, id: 2, policy_version_id: 99, work_date: '2024-03-01' },
        parent,
      ],
      [
        'missing department',
        'attendance_sessions',
        { ...session, id: 2, work_date: '2024-03-01', department_id: null },
        'ER_BAD_NULL_ERROR',
      ],
      [
        'duplicate check-in',
        'attendance_events',
        { ...event, id: 2 },
        duplicate,
      ],
      [
        'orphan punch',
        'attendance_events',
        { ...event, id: 2, session_id: 99 },
        parent,
      ],
      [
        'duplicate photo',
        'photo_evidence',
        { ...photo, object_key: Buffer.alloc(16, 3) },
        duplicate,
      ],
      [
        'orphan review',
        'evidence_reviews',
        { ...review, event_id: 99 },
        parent,
      ],
      [
        'unknown decision',
        'evidence_reviews',
        { ...review, decision: 'PENDING' },
        invalidEnum,
      ],
      ['empty reason', 'evidence_reviews', { ...review, reason: ' ' }, check],
      [
        'orphan receipt',
        'attendance_receipts',
        { ...receipt, result_event_id: 99 },
        parent,
      ],
      [
        'unknown operation',
        'attendance_receipts',
        { ...receipt, operation: 'OTHER' },
        invalidEnum,
      ],
      [
        'empty request key',
        'attendance_receipts',
        { ...receipt, request_key: Buffer.alloc(0) },
        check,
      ],
      [
        'short fingerprint',
        'attendance_receipts',
        { ...receipt, payload_fingerprint: Buffer.alloc(1) },
        check,
      ],
      ['orphan audit', 'evidence_audit', { ...audit, event_id: 99 }, parent],
      [
        'unknown action',
        'evidence_audit',
        { ...audit, action: 'OTHER' },
        invalidEnum,
      ],
    ];
    it.each(invalidInserts)('rejects %s', async (_label, table, row, code) => {
      await expect(insert(table, row)).rejects.toMatchObject({
        driverError: { code },
      });
    });

    it.each([
      [
        'short storage key',
        "UPDATE photo_evidence SET object_key=X'12'",
        check,
      ],
      ['empty policy code', "UPDATE shift_policy_versions SET code=' '", check],
      ['zero version', 'UPDATE shift_policy_versions SET version=0', check],
      [
        'invalid clock',
        "UPDATE shift_policy_versions SET local_start='24:00:00'",
        check,
      ],
      [
        'zero duration',
        'UPDATE shift_policy_versions SET local_end=local_start, end_day_offset=0',
        check,
      ],
      [
        'over 24 hours',
        "UPDATE shift_policy_versions SET local_end='23:00'",
        check,
      ],
      [
        'unsupported day offset',
        'UPDATE shift_policy_versions SET end_day_offset=2',
        check,
      ],
      [
        'empty date range',
        'UPDATE shift_assignments SET effective_until=effective_from',
        check,
      ],
      [
        'unknown timezone',
        "UPDATE shift_assignments SET work_timezone='UTC'",
        invalidEnum,
      ],
      [
        'zero planned duration',
        'UPDATE attendance_sessions SET planned_end_utc=planned_start_utc',
        check,
      ],
      [
        'planned span over 24 hours',
        'UPDATE attendance_sessions SET planned_end_utc=planned_start_utc + INTERVAL 86400000001 MICROSECOND',
        check,
      ],
      [
        'unknown punch',
        "UPDATE attendance_events SET event_type='BREAK'",
        invalidEnum,
      ],
      [
        'unknown photo source',
        "UPDATE photo_evidence SET source='OTHER'",
        invalidEnum,
      ],
      [
        'unknown media type',
        "UPDATE photo_evidence SET media_type='image/gif'",
        invalidEnum,
      ],
      ['empty photo', 'UPDATE photo_evidence SET byte_size=0', check],
      ['zero width', 'UPDATE photo_evidence SET width_px=0', check],
      ['zero height', 'UPDATE photo_evidence SET height_px=0', check],
      [
        'incomplete envelope',
        'UPDATE photo_evidence SET envelope_version=1',
        check,
      ],
      ['orphan key id', "UPDATE photo_evidence SET key_id='unused'", check],
      [
        'zero envelope version',
        "UPDATE photo_evidence SET envelope_version=0,key_id='unused'",
        check,
      ],
      [
        'blank key id',
        "UPDATE photo_evidence SET envelope_version=1,key_id=' '",
        check,
      ],
      [
        'unvalidated staged photo',
        "UPDATE photo_evidence SET storage_state='STORED',envelope_version=1,key_id='unused'",
        check,
      ],
      [
        'missing envelope',
        "UPDATE photo_evidence SET storage_state='STORED',validation_state='PASSED'",
        check,
      ],
      [
        'unknown validation',
        "UPDATE photo_evidence SET validation_state='OK'",
        invalidEnum,
      ],
      [
        'unknown lifecycle',
        "UPDATE photo_evidence SET storage_state='READY'",
        invalidEnum,
      ],
      ['orphan evidence', 'UPDATE photo_evidence SET event_id=100', parent],
      [
        'referenced event deletion',
        'DELETE FROM attendance_events WHERE id=1',
        child,
      ],
      [
        'referenced session deletion',
        'DELETE FROM attendance_sessions WHERE id=1',
        child,
      ],
      [
        'referenced assignment deletion',
        'DELETE FROM shift_assignments WHERE id=1',
        child,
      ],
      [
        'referenced policy deletion',
        'DELETE FROM shift_policy_versions WHERE id=1',
        child,
      ],
    ])('rejects %s', async (_label, sql, code) => {
      await expect(tx.query(sql)).rejects.toMatchObject({
        driverError: { code },
      });
    });

    it('permits one final decision and one receipt per scoped key', async () => {
      expect(await tx.query('SELECT decision FROM evidence_reviews')).toEqual(
        [],
      );
      await insert('evidence_reviews', review);
      await expect(
        insert('evidence_reviews', { ...review, decision: 'APPROVED' }),
      ).rejects.toMatchObject({ driverError: { code: duplicate } });
      await expect(
        tx.query('DELETE FROM photo_evidence'),
      ).rejects.toMatchObject({ driverError: { code: child } });
      await insert('attendance_receipts', receipt);
      await expect(
        insert('attendance_receipts', {
          ...receipt,
          payload_fingerprint: Buffer.alloc(32),
        }),
      ).rejects.toMatchObject({ driverError: { code: duplicate } });
      await insert('attendance_receipts', {
        ...receipt,
        actor_employee_id: 9,
        operation: 'REVIEW',
      });
      await insert('attendance_receipts', { ...receipt, actor_employee_id: 9 });
      await insert('attendance_receipts', {
        ...receipt,
        request_key: Buffer.from('KEY'),
      });
    });
  },
);
