import type { QueryRunner, DataSource } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { Injectable } from '@nestjs/common';
import {
  choice,
  conflict,
  day,
  fields,
  integer,
  invalid,
  missing,
  page,
  pageInput,
  zones,
} from './input.js';
import type { Zone } from './input.js';
import { transaction } from './transaction.js';

export const utc = (column: string) =>
  `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s.%fZ')`;
export async function dbNow(db: QueryRunner) {
  return (await db.query(`SELECT ${utc('UTC_TIMESTAMP(6)')} AS instant`))[0]
    .instant as string;
}
interface Assignment {
  assignmentId: number;
  employeeId: number;
  policyVersionId: number;
  workTimezone: Zone;
  effectiveFrom: string;
  effectiveUntil: string | null;
  localStart: string;
  localEnd: string;
  endDayOffset: number;
  graceMinutes: number;
}
const assignmentSelect = `SELECT a.id assignmentId, a.employee_id employeeId, p.id policyVersionId,
  a.effective_from effectiveFrom, a.effective_until effectiveUntil, a.work_timezone workTimezone,
  p.local_start localStart, p.local_end localEnd, p.end_day_offset endDayOffset, p.grace_minutes graceMinutes
  FROM shift_assignments a JOIN shift_policy_versions p ON p.id=a.policy_version_id`;

export function occurrences(assignments: Assignment[], now: string) {
  const instant = Temporal.Instant.from(now);
  return assignments.flatMap((a) => {
    const today = instant.toZonedDateTimeISO(a.workTimezone).toPlainDate();
    return [today.subtract({ days: 1 }), today].flatMap((date) => {
      const workDate = date.toString();
      if (
        workDate < a.effectiveFrom ||
        (a.effectiveUntil && workDate >= a.effectiveUntil)
      )
        return [];
      const at = (d: Temporal.PlainDate, time: string) =>
        d
          .toPlainDateTime(time)
          .toZonedDateTime(a.workTimezone)
          .toInstant()
          .toString({ fractionalSecondDigits: 6 });
      const plannedStartUtc = at(date, a.localStart);
      const plannedEndUtc = at(date.add({ days: a.endDayOffset }), a.localEnd);
      if (!date.equals(today) && now >= plannedEndUtc) return [];
      return [
        {
          assignmentId: a.assignmentId,
          policyVersionId: a.policyVersionId,
          workTimezone: a.workTimezone,
          graceMinutes: a.graceMinutes,
          workDate,
          plannedStartUtc,
          plannedEndUtc,
        },
      ];
    });
  });
}
export async function currentOccurrences(
  db: QueryRunner,
  employeeId: number,
  now: string,
) {
  // These three Indonesian zones are within one calendar day of UTC.
  const date = now.slice(0, 10);
  const rows: Assignment[] = await db.query(
    assignmentSelect +
      ` WHERE a.employee_id=?
    AND a.effective_from <= DATE_ADD(?,INTERVAL 1 DAY)
    AND (a.effective_until IS NULL OR a.effective_until > DATE_SUB(?,INTERVAL 1 DAY))`,
    [employeeId, date, date],
  );
  return occurrences(rows, now);
}
export function resolvePunch(
  options: ReturnType<typeof occurrences>,
  now: string,
  requested?: string,
) {
  const open = options.filter(
    (o) => now < o.plannedEndUtc && (!requested || o.workDate === requested),
  );
  if (open.length > 1)
    conflict('AMBIGUOUS_SHIFT', 'Specify the intended local workDate');
  if (!open.length)
    conflict('NO_OPEN_SHIFT', 'No assigned shift is open for this work date');
  return open[0];
}

@Injectable()
export class Scheduling {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async publish(value: unknown) {
    const b = fields(value, [
      'code',
      'version',
      'localStart',
      'localEnd',
      'endDayOffset',
      'graceMinutes',
    ]);
    if (typeof b.code !== 'string' || !/^[A-Z0-9_-]{1,32}$/u.test(b.code))
      invalid('code');
    const clock = (v: unknown) =>
      typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(v)
        ? v
        : invalid('local clock');
    const start = clock(b.localStart),
      end = clock(b.localEnd),
      offset = integer(b.endDayOffset, 'endDayOffset', 0, 1);
    if (offset !== Number(end <= start)) invalid('shift duration');
    const version = integer(b.version, 'version', 1, 65535),
      grace = integer(b.graceMinutes, 'graceMinutes', 0, 65535);
    return transaction(this.db, undefined, async (tx) => {
      const r = await tx.query(
        `INSERT INTO shift_policy_versions
        (code,version,local_start,local_end,end_day_offset,grace_minutes) VALUES (?,?,?,?,?,?)`,
        [b.code, version, start, end, offset, grace],
      );
      return { id: r.insertId as number };
    });
  }
  async assign(employeeId: number, workTimezone: Zone, value: unknown) {
    const b = fields(value, [
      'policyVersionId',
      'effectiveFrom',
      'effectiveUntil',
    ]);
    const from = day(b.effectiveFrom, 'effectiveFrom');
    const until =
      b.effectiveUntil === undefined || b.effectiveUntil === null
        ? null
        : day(b.effectiveUntil, 'effectiveUntil');
    const policy = integer(b.policyVersionId, 'policyVersionId');
    choice(workTimezone, 'workTimezone', zones);
    if (until && until <= from) invalid('assignment range');
    return transaction(this.db, employeeId, async (tx) => {
      if (
        !(
          await tx.query('SELECT id FROM shift_policy_versions WHERE id=?', [
            policy,
          ])
        ).length
      )
        missing();
      const overlap = await tx.query(
        `SELECT id FROM shift_assignments WHERE employee_id=?
        AND (? IS NULL OR effective_from < ?) AND (effective_until IS NULL OR effective_until > ?) LIMIT 1`,
        [employeeId, until, until, from],
      );
      if (overlap.length)
        conflict('ASSIGNMENT_OVERLAP', 'Assignment dates overlap');
      const r = await tx.query(
        `INSERT INTO shift_assignments
        (employee_id,policy_version_id,work_timezone,effective_from,effective_until) VALUES (?,?,?,?,?)`,
        [employeeId, policy, workTimezone, from, until],
      );
      return { id: r.insertId as number };
    });
  }
  async close(employeeId: number, id: number, value: unknown) {
    const until = day(
      fields(value, ['effectiveUntil']).effectiveUntil,
      'effectiveUntil',
    );
    return transaction(this.db, employeeId, async (tx) => {
      const [row] = await tx.query(
        'SELECT * FROM shift_assignments WHERE id=? AND employee_id=? FOR UPDATE',
        [id, employeeId],
      );
      if (!row) missing();
      if (
        until <= row.effective_from ||
        (row.effective_until && until >= row.effective_until)
      )
        conflict(
          'INVALID_CLOSURE',
          'Closure must shorten the assignment at a future local date',
        );
      if (
        (
          await tx.query(
            'SELECT id FROM attendance_sessions WHERE assignment_id=? AND work_date>=? LIMIT 1',
            [id, until],
          )
        ).length
      )
        conflict(
          'HISTORICAL_SESSION',
          'Closure would exclude a recorded session',
        );
      const boundary = Temporal.PlainDate.from(until)
        .toZonedDateTime(row.work_timezone)
        .toInstant()
        .toString()
        .slice(0, -1);
      const update = await tx.query(
        'UPDATE shift_assignments SET effective_until=? WHERE id=? AND UTC_TIMESTAMP(6) < CAST(? AS DATETIME(6))',
        [until, id, boundary],
      );
      if (!update.affectedRows)
        conflict(
          'INVALID_CLOSURE',
          'Closure must start at a future local date',
        );
      return { id, effectiveUntil: until };
    });
  }
  async policies(value: unknown) {
    const { afterId, limit } = pageInput(fields(value, ['afterId', 'limit']));
    return page(
      await this.db.query(
        `SELECT id,code,version,local_start localStart,local_end localEnd,
      end_day_offset endDayOffset,grace_minutes graceMinutes FROM shift_policy_versions WHERE id>? ORDER BY id LIMIT ?`,
        [afterId, limit + 1],
      ),
      limit,
    );
  }
  async list(employeeId: number, value: unknown) {
    const { afterId, limit } = pageInput(fields(value, ['afterId', 'limit']));
    const rows = await this.db.query(
      assignmentSelect +
        ' WHERE a.employee_id=? AND a.id>? ORDER BY a.id LIMIT ?',
      [employeeId, afterId, limit + 1],
    );
    return page(
      rows.map((r: Assignment) => ({ ...r, id: r.assignmentId })),
      limit,
    );
  }
}
