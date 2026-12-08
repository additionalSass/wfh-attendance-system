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
interface TimezonePeriod {
  workTimezone: Zone;
  effectiveFrom: string;
  effectiveUntil: string | null;
}
interface Assignment extends TimezonePeriod {
  assignmentId: number;
  employeeId: number;
  policyVersionId: number;
  localStart: string;
  localEnd: string;
  endDayOffset: number;
  graceMinutes: number;
}
export interface AssignmentTimezone extends TimezonePeriod {
  id: number;
  assignmentId: number;
}
const assignmentSelect = `SELECT a.id assignmentId, a.employee_id employeeId, p.id policyVersionId,
  a.effective_from effectiveFrom, a.effective_until effectiveUntil, a.work_timezone workTimezone,
  p.local_start localStart, p.local_end localEnd, p.end_day_offset endDayOffset, p.grace_minutes graceMinutes
  FROM shift_assignments a JOIN shift_policy_versions p ON p.id=a.policy_version_id`;
const timezoneSelect = `SELECT t.id, t.assignment_id assignmentId, t.work_timezone workTimezone,
  t.effective_from effectiveFrom, t.effective_until effectiveUntil FROM shift_assignment_timezones t`;

async function protectTimezoneDates(
  tx: QueryRunner,
  employeeId: number,
  from: string,
  until: string | null,
  baseZone: Zone,
  overrideZone: Zone,
) {
  const now = Temporal.Instant.from(await dbNow(tx));
  if (
    [baseZone, overrideZone].some(
      (zone) => from < now.toZonedDateTimeISO(zone).toPlainDate().toString(),
    )
  )
    conflict(
      'PAST_TIMEZONE_CHANGE',
      'A timezone change cannot start on a past work date',
    );
  if (
    (
      await tx.query(
        `SELECT id FROM attendance_sessions WHERE employee_id=? AND work_date>=?
    AND (? IS NULL OR work_date < ?) LIMIT 1`,
        [employeeId, from, until, until],
      )
    ).length
  )
    conflict(
      'HISTORICAL_SESSION',
      'A timezone change would affect recorded attendance',
    );
}

function covers(period: TimezonePeriod, date: string) {
  return (
    date >= period.effectiveFrom &&
    (!period.effectiveUntil || date < period.effectiveUntil)
  );
}

export function occurrences(
  assignments: Assignment[],
  now: string,
  timezones: AssignmentTimezone[] = [],
) {
  const instant = Temporal.Instant.from(now);
  const localDates = new Map(
    zones.map((zone) => {
      const today = instant.toZonedDateTimeISO(zone).toPlainDate();
      return [
        zone,
        {
          today: today.toString(),
          yesterday: today.subtract({ days: 1 }).toString(),
        },
      ];
    }),
  );
  const workDates = [
    ...new Set(
      [...localDates.values()].flatMap(({ today, yesterday }) => [
        yesterday,
        today,
      ]),
    ),
  ].sort();
  return assignments.flatMap((a) => {
    const periods = timezones.filter(
      (period) => period.assignmentId === a.assignmentId,
    );
    return workDates.flatMap((workDate) => {
      if (!covers(a, workDate)) return [];
      const workTimezone =
        periods.find((period) => covers(period, workDate))?.workTimezone ??
        a.workTimezone;
      const { today, yesterday } = localDates.get(workTimezone)!;
      if (workDate !== today && workDate !== yesterday) return [];
      const date = Temporal.PlainDate.from(workDate);
      const at = (d: Temporal.PlainDate, time: string) =>
        d
          .toPlainDateTime(time)
          .toZonedDateTime(workTimezone)
          .toInstant()
          .toString({ fractionalSecondDigits: 6 });
      const plannedStartUtc = at(date, a.localStart);
      const plannedEndUtc = at(date.add({ days: a.endDayOffset }), a.localEnd);
      if (workDate === yesterday && now >= plannedEndUtc) return [];
      return [
        {
          assignmentId: a.assignmentId,
          policyVersionId: a.policyVersionId,
          workTimezone,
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
  if (!rows.length) return [];
  const timezones: AssignmentTimezone[] = await db.query(
    timezoneSelect +
      ` JOIN shift_assignments a ON a.id=t.assignment_id
    WHERE a.employee_id=? AND t.effective_from <= DATE_ADD(?,INTERVAL 1 DAY)
    AND (t.effective_until IS NULL OR t.effective_until > DATE_SUB(?,INTERVAL 1 DAY))`,
    [employeeId, date, date],
  );
  return occurrences(rows, now, timezones);
}
export function resolvePunch(
  options: ReturnType<typeof occurrences>,
  now: string,
  requested?: string,
  expectedWorkTimezone?: Zone,
) {
  const open = options.filter(
    (o) => now < o.plannedEndUtc && (!requested || o.workDate === requested),
  );
  if (open.length > 1)
    conflict('AMBIGUOUS_SHIFT', 'Specify the intended local workDate');
  if (!open.length)
    conflict('NO_OPEN_SHIFT', 'No assigned shift is open for this work date');
  if (expectedWorkTimezone && open[0].workTimezone !== expectedWorkTimezone)
    conflict(
      'SHIFT_CHANGED',
      'The work timezone changed. Refresh the schedule',
    );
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
      const row = await this.assignment(tx, employeeId, id);
      if (
        until <= row.effectiveFrom ||
        (row.effectiveUntil && until >= row.effectiveUntil)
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
        .toZonedDateTime(row.workTimezone)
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
      await tx.query(
        'DELETE FROM shift_assignment_timezones WHERE assignment_id=? AND effective_from>=?',
        [id, until],
      );
      await tx.query(
        `UPDATE shift_assignment_timezones SET effective_until=? WHERE assignment_id=?
        AND (effective_until IS NULL OR effective_until>?)`,
        [until, id, until],
      );
      return { id, effectiveUntil: until };
    });
  }
  private async assignment(tx: QueryRunner, employeeId: number, id: number) {
    const [row] = (await tx.query(
      assignmentSelect + ' WHERE a.id=? AND a.employee_id=?',
      [id, employeeId],
    )) as Assignment[];
    return row ?? missing();
  }
  async timezones(employeeId: number, id: number, value: unknown) {
    const { afterId, limit } = pageInput(fields(value, ['afterId', 'limit']));
    return this.db.transaction('REPEATABLE READ', async (manager) => {
      const tx = manager.queryRunner!;
      await this.assignment(tx, employeeId, id);
      return page<AssignmentTimezone>(
        await tx.query(
          timezoneSelect +
            ' WHERE t.assignment_id=? AND t.id>? ORDER BY t.id LIMIT ?',
          [id, afterId, limit + 1],
        ),
        limit,
      );
    });
  }
  async setTimezone(employeeId: number, id: number, value: unknown) {
    const b = fields(value, [
      'workTimezone',
      'effectiveFrom',
      'effectiveUntil',
    ]);
    const zone = choice(b.workTimezone, 'workTimezone', zones);
    const from = day(b.effectiveFrom, 'effectiveFrom');
    const until =
      b.effectiveUntil == null ? null : day(b.effectiveUntil, 'effectiveUntil');
    if (until && until <= from) invalid('timezone period');
    return transaction(this.db, employeeId, async (tx) => {
      const assignment = await this.assignment(tx, employeeId, id);
      if (
        !covers(assignment, from) ||
        (assignment.effectiveUntil &&
          (!until || until > assignment.effectiveUntil))
      )
        conflict(
          'TIMEZONE_OUTSIDE_ASSIGNMENT',
          'The timezone period must fit inside this assignment',
        );
      const [overlap] = (await tx.query(
        timezoneSelect +
          ` WHERE t.assignment_id=? AND (? IS NULL OR t.effective_from<?)
        AND (t.effective_until IS NULL OR t.effective_until>?) LIMIT 1`,
        [id, until, until, from],
      )) as AssignmentTimezone[];
      if (overlap) {
        if (
          overlap.workTimezone === zone &&
          overlap.effectiveFrom === from &&
          overlap.effectiveUntil === until
        )
          return { id: overlap.id };
        conflict('TIMEZONE_OVERLAP', 'Work timezone periods cannot overlap');
      }
      await protectTimezoneDates(
        tx,
        employeeId,
        from,
        until,
        assignment.workTimezone,
        zone,
      );
      const result = await tx.query(
        `INSERT INTO shift_assignment_timezones (assignment_id,work_timezone,effective_from,effective_until)
        VALUES (?,?,?,?)`,
        [id, zone, from, until],
      );
      return { id: result.insertId as number };
    });
  }
  async closeTimezone(
    employeeId: number,
    id: number,
    timezoneId: number,
    value: unknown,
  ) {
    const until = day(
      fields(value, ['effectiveUntil']).effectiveUntil,
      'effectiveUntil',
    );
    return transaction(this.db, employeeId, async (tx) => {
      const assignment = await this.assignment(tx, employeeId, id);
      const [period] = (await tx.query(
        timezoneSelect + ' WHERE t.assignment_id=? AND t.id=?',
        [id, timezoneId],
      )) as AssignmentTimezone[];
      if (!period) missing();
      if (
        until < period.effectiveFrom ||
        (period.effectiveUntil && until > period.effectiveUntil)
      )
        conflict(
          'INVALID_TIMEZONE_END',
          'The end date must shorten or cancel the timezone period',
        );
      if (until === period.effectiveUntil)
        return { id: timezoneId, effectiveUntil: until };
      await protectTimezoneDates(
        tx,
        employeeId,
        until,
        period.effectiveUntil,
        assignment.workTimezone,
        period.workTimezone,
      );
      if (until === period.effectiveFrom) {
        await tx.query('DELETE FROM shift_assignment_timezones WHERE id=?', [
          timezoneId,
        ]);
      } else {
        await tx.query(
          'UPDATE shift_assignment_timezones SET effective_until=? WHERE id=?',
          [until, timezoneId],
        );
      }
      return { id: timezoneId, effectiveUntil: until };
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
