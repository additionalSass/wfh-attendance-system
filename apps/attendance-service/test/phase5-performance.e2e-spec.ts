import { appendFileSync } from 'node:fs';
import { cpus, release, availableParallelism } from 'node:os';
import type { DataSource } from 'typeorm';
import {
  database,
  employee,
  admin,
  allDay,
  SyntheticPhoto,
  bytes,
} from './phase5-fixtures.js';
import {
  AttendanceReads,
  monitoringQuery,
  pendingSql,
} from '../src/attendance/attendance-reads.js';
import { AttendanceWrites } from '../src/attendance/attendance-writes.js';
import { Scheduling } from '../src/attendance/schedule.js';

function report(metric: object) {
  appendFileSync(
    process.env.PHASE5_METRICS_FILE!,
    JSON.stringify(metric) + '\n',
  );
}
async function measure(
  name: string,
  count: number,
  parallel: number,
  operation: (i: number) => Promise<void>,
) {
  let next = 0,
    errors = 0;
  const latency: number[] = [];
  const started = performance.now();
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (next < count) {
        const i = next++;
        const begin = performance.now();
        try {
          await operation(i);
        } catch {
          errors++;
        }
        latency.push(performance.now() - begin);
      }
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  latency.sort((a, b) => a - b);
  const percentile = (p: number) =>
    Number(latency[Math.ceil(count * p) - 1].toFixed(2));
  report({
    name,
    count,
    parallel,
    errors,
    opsPerSecond: Number((count / seconds).toFixed(1)),
    p50ms: percentile(0.5),
    p95ms: percentile(0.95),
    p99ms: percentile(0.99),
  });
  expect(errors).toBe(0);
}
describe.skipIf(!process.env.PHASE5_TEST_SERVER)(
  'Phase 5 preliminary backend measurements',
  () => {
    let owner: DataSource, db: DataSource;
    beforeAll(async () => {
      owner = await database(false, 1);
      db = await database(true);
    });
    afterAll(async () => {
      await db?.destroy();
      await owner?.destroy();
    });
    it('measures concurrent CICO and indexed monitoring on 5,000 synthetic employee references', async () => {
      const policy = await new Scheduling(db).publish({
        ...allDay,
        code: 'BENCH',
      });
      const fixtureDate = Temporal.Now.plainDateISO('Asia/Jakarta')
        .subtract({ days: 1 })
        .toString();
      await owner.query('SET SESSION cte_max_recursion_depth=5100');
      await owner.query(
        `INSERT INTO shift_assignments(employee_id,policy_version_id,work_timezone,effective_from)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000)
      SELECT i+100000,?,'Asia/Jakarta',? FROM n`,
        [policy.id, fixtureDate],
      );
      await owner.query(
        `INSERT INTO attendance_sessions(assignment_id,employee_id,policy_version_id,work_date,department_id,
      work_timezone,grace_minutes,planned_start_utc,planned_end_utc)
      SELECT id,employee_id,policy_version_id,?,1+MOD(employee_id,20),work_timezone,5,
      TIMESTAMP(?)-INTERVAL 7 HOUR,TIMESTAMP(?)+INTERVAL 17 HOUR FROM shift_assignments WHERE policy_version_id=?`,
        [fixtureDate, fixtureDate, fixtureDate, policy.id],
      );
      for (const [op, hours] of [
        ['CHECK_IN', 8],
        ['CHECK_OUT', 17],
      ] as const) {
        await owner.query(
          `INSERT INTO attendance_events(session_id,event_type,submitted_at)
        SELECT id,?,planned_start_utc+INTERVAL ? HOUR FROM attendance_sessions WHERE policy_version_id=?`,
          [op, hours, policy.id],
        );
      }
      await owner.query(
        `INSERT INTO photo_evidence (event_id,source,object_key,media_type,byte_size,width_px,height_px,validation_state,
      storage_state,envelope_version,key_id,expires_at)
      SELECT e.id,IF(MOD(s.employee_id,10)=0,'MANUAL','CAMERA'),UNHEX(LPAD(HEX(e.id),32,'0')),
      'image/png',16,8,8,'PASSED','STORED',1,'synthetic-test-only',e.submitted_at+INTERVAL 30 DAY
      FROM attendance_events e JOIN attendance_sessions s ON s.id=e.session_id WHERE s.policy_version_id=?`,
        [policy.id],
      );
      await owner.query(
        `INSERT INTO attendance_receipts SELECT s.employee_id,e.event_type,'fixture',UNHEX(SHA2('fixture',256)),e.id,
      e.submitted_at+INTERVAL 24 HOUR FROM attendance_events e JOIN attendance_sessions s ON s.id=e.session_id WHERE s.policy_version_id=?`,
        [policy.id],
      );
      await owner.query(
        'ANALYZE TABLE attendance_sessions,attendance_events,photo_evidence',
      );
      const [env] = await owner.query(
        'SELECT VERSION() mysql,@@innodb_buffer_pool_size bufferBytes',
      );
      report({
        ...env,
        os: release(),
        cpu: cpus()[0].model,
        logicalCPUs: availableParallelism(),
        node: process.version,
        pool: 5,
      });
      const reads = new AttendanceReads(db),
        writes = new AttendanceWrites(db, new SyntheticPhoto());
      const sessions: number[] = [];
      const concurrency = 12;
      await measure('check-in', 240, concurrency, async (i) => {
        const r = await writes.punch(
          employee(100001 + i),
          'CHECK_IN',
          'burst',
          { source: 'CAMERA' },
          bytes,
        );
        sessions[i] = r.sessionId;
      });
      await measure('check-out', 240, concurrency, async (i) => {
        await writes.punch(
          employee(100001 + i),
          'CHECK_OUT',
          'burst',
          { source: 'CAMERA', sessionId: sessions[i] },
          bytes,
        );
      });
      const filter = {
        departmentId: 7,
        from: fixtureDate,
        through: fixtureDate,
        limit: 50,
      };
      const first = await reads.list(admin, true, filter);
      expect(first.items).toHaveLength(50);
      const queue = await reads.pending(admin, { limit: 50 });
      expect(queue.items).toHaveLength(50);
      await measure('HR date/department page', 120, concurrency, async (i) => {
        await reads.list(admin, true, {
          ...filter,
          afterId: i % 2 ? first.nextAfterId : 0,
        });
      });
      await measure('pending manual page', 120, concurrency, async (i) => {
        await reads.pending(admin, {
          limit: 50,
          afterId: i % 2 ? queue.nextAfterId : 0,
        });
      });
      const monitor = monitoringQuery(undefined, filter);
      for (const [name, sql, params] of [
        ['department', monitor.sql, monitor.params],
        ['pending', pendingSql, [0, 51]],
      ] as const) {
        const plan = await db.query('EXPLAIN ' + sql, [...params]);
        report({
          name,
          plan: plan.map(
            (r: {
              table: string;
              key: string;
              rows: number;
              Extra: string;
            }) => ({
              table: r.table,
              index: r.key,
              rows: r.rows,
              extra: r.Extra,
            }),
          ),
        });
      }
      const [final] = await db.query(
        `SELECT COUNT(DISTINCT s.id) sessions,COUNT(p.event_id) photos FROM attendance_sessions s
      JOIN attendance_events e ON e.session_id=s.id JOIN photo_evidence p ON p.event_id=e.id WHERE s.policy_version_id=?`,
        [policy.id],
      );
      expect([Number(final.sessions), Number(final.photos)]).toEqual([
        5240, 10480,
      ]);
    }, 120000);
  },
);
