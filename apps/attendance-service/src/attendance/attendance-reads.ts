import { locationColumns } from './location.js';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import {
  choice,
  day,
  fields,
  integer,
  invalid,
  missing,
  page,
  pageInput,
  requireHr,
} from './input.js';
import type { Actor } from './input.js';
import { currentOccurrences, dbNow, utc } from './schedule.js';

const late =
  'ci.submitted_at > DATE_ADD(s.planned_start_utc, INTERVAL s.grace_minutes MINUTE)';
export const timingColumns = `CASE WHEN ci.id IS NULL THEN 'NOT_CHECKED_IN' WHEN co.id IS NULL THEN 'CHECKED_IN' ELSE 'COMPLETED' END status,
  CASE WHEN ci.id IS NULL THEN NULL WHEN ${late} THEN 'LATE' ELSE 'ON_TIME' END punctuality,
  CAST(TIMESTAMPDIFF(MICROSECOND,ci.submitted_at,co.submitted_at) AS CHAR) elapsedMicroseconds`;
const summary = `SELECT s.id,s.employee_id employeeId,s.work_date workDate,s.department_id departmentId,
  s.assignment_id assignmentId,s.policy_version_id policyVersionId,s.work_timezone workTimezone,s.grace_minutes graceMinutes,
  ${utc('s.planned_start_utc')} plannedStartUtc,${utc('s.planned_end_utc')} plannedEndUtc,
  ${utc('ci.submitted_at')} checkedInAt,${utc('co.submitted_at')} checkedOutAt,
  CASE WHEN ci.id IS NULL THEN NULL ELSE ${locationColumns('ci')} END checkedInLocation,
  CASE WHEN co.id IS NULL THEN NULL ELSE ${locationColumns('co')} END checkedOutLocation,
  ${timingColumns}
  FROM attendance_sessions s
  LEFT JOIN attendance_events ci ON ci.session_id=s.id AND ci.event_type='CHECK_IN'
  LEFT JOIN attendance_events co ON co.session_id=s.id AND co.event_type='CHECK_OUT'`;
const photoSelect = `SELECT p.event_id id, e.session_id sessionId,s.employee_id employeeId,
  e.event_type eventType,${utc('e.submitted_at')} submittedAt,
  ${locationColumns('e')} location,
  p.source,p.validation_state validationState,p.storage_state storageState,${utc('p.expires_at')} expiresAt,
  p.media_type mediaType,p.byte_size byteSize,p.width_px width,p.height_px height,
  CASE WHEN p.source='MANUAL' THEN COALESCE(r.decision,'PENDING') ELSE NULL END reviewStatus,
  r.reviewer_employee_id reviewerEmployeeId, ${utc('r.decided_at')} decidedAt,r.reason
  FROM photo_evidence p JOIN attendance_events e ON e.id=p.event_id JOIN attendance_sessions s ON s.id=e.session_id
  LEFT JOIN evidence_reviews r ON r.event_id=p.event_id`;
export function monitoringQuery(employee: number | undefined, value: unknown) {
  const common = [
    'afterId',
    'limit',
    'from',
    'through',
    'status',
    'punctuality',
    'source',
    'reviewStatus',
  ];
  const q = fields(
    value,
    employee === undefined ? [...common, 'employeeId', 'departmentId'] : common,
  );
  const { afterId, limit } = pageInput(q);
  const where = ['s.id>?'],
    params: unknown[] = [afterId];
  const bind = (sql: string, v: unknown) => {
    where.push(sql);
    params.push(v);
  };
  if (employee !== undefined || q.employeeId !== undefined)
    bind('s.employee_id=?', employee ?? integer(q.employeeId, 'employeeId'));
  if (q.departmentId !== undefined)
    bind('s.department_id=?', integer(q.departmentId, 'departmentId'));
  if (q.from !== undefined) bind('s.work_date>=?', day(q.from, 'from'));
  if (q.through !== undefined)
    bind('s.work_date<=?', day(q.through, 'through'));
  if (
    typeof q.from === 'string' &&
    typeof q.through === 'string' &&
    q.from > q.through
  )
    invalid('work date range');
  if (q.status !== undefined)
    where.push(
      choice(q.status, 'status', ['CHECKED_IN', 'COMPLETED']) === 'COMPLETED'
        ? 'co.id IS NOT NULL'
        : 'ci.id IS NOT NULL AND co.id IS NULL',
    );
  if (q.punctuality !== undefined)
    bind(
      `(${late})=?`,
      Number(
        choice(q.punctuality, 'punctuality', ['LATE', 'ON_TIME']) === 'LATE',
      ),
    );
  const photo = ['e.session_id=s.id'];
  if (q.source !== undefined) {
    photo.push('p.source=?');
    params.push(choice(q.source, 'source', ['CAMERA', 'MANUAL']));
  }
  if (q.reviewStatus !== undefined) {
    const status = choice(q.reviewStatus, 'reviewStatus', [
      'PENDING',
      'APPROVED',
      'REJECTED',
    ]);
    photo.push("p.source='MANUAL'");
    if (status === 'PENDING') photo.push('r.event_id IS NULL');
    else {
      photo.push('r.decision=?');
      params.push(status);
    }
  }
  if (photo.length > 1)
    where.push(`EXISTS (SELECT 1 FROM attendance_events e JOIN photo_evidence p ON p.event_id=e.id
    LEFT JOIN evidence_reviews r ON r.event_id=e.id WHERE ${photo.join(' AND ')})`);
  return {
    sql: summary + ' WHERE ' + where.join(' AND ') + ' ORDER BY s.id LIMIT ?',
    params: [...params, limit + 1],
    limit,
  };
}
// Select the actionable page before joining its session and metadata projections.
export const pendingSql =
  photoSelect +
  ` JOIN (
  SELECT queued.event_id FROM photo_evidence queued
  WHERE queued.source='MANUAL' AND queued.event_id>? AND queued.validation_state='PASSED'
    AND queued.storage_state='STORED' AND queued.expires_at>UTC_TIMESTAMP(6)
    AND NOT EXISTS (SELECT 1 FROM evidence_reviews decided WHERE decided.event_id=queued.event_id)
  ORDER BY queued.event_id LIMIT ?
) pending ON pending.event_id=p.event_id ORDER BY p.event_id`;

@Injectable()
export class AttendanceReads {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async current(actor: Actor) {
    return this.db.transaction('REPEATABLE READ', async (manager) => {
      const tx = manager.queryRunner!;
      const now = await dbNow(tx);
      const options = await currentOccurrences(tx, actor.id, now);
      const shifts = [];
      for (const option of options) {
        const [row] = await tx.query(
          summary + ' WHERE s.employee_id=? AND s.work_date=?',
          [actor.id, option.workDate],
        );
        shifts.push(
          row ?? {
            ...option,
            id: null,
            employeeId: actor.id,
            status: 'NOT_CHECKED_IN',
            checkedInAt: null,
            checkedOutAt: null,
            punctuality: null,
            elapsedMicroseconds: null,
            checkedInLocation: null,
            checkedOutLocation: null,
          },
        );
      }
      return { asOf: now, shifts };
    });
  }
  async list(actor: Actor, hr: boolean, q: unknown) {
    if (hr) requireHr(actor);
    const { sql, params, limit } = monitoringQuery(
      hr ? undefined : actor.id,
      q,
    );
    return page(await this.db.query(sql, params), limit);
  }
  async detail(actor: Actor, hr: boolean, id: number) {
    if (hr) requireHr(actor);
    return this.db.transaction('REPEATABLE READ', async (m: EntityManager) => {
      const [row] = await m.query(
        summary + (hr ? ' WHERE s.id=?' : ' WHERE s.id=? AND s.employee_id=?'),
        hr ? [id] : [id, actor.id],
      );
      if (!row) missing();
      return {
        ...row,
        events: await m.query(
          photoSelect + ' WHERE e.session_id=? ORDER BY e.id',
          [id],
        ),
      };
    });
  }
  async pending(actor: Actor, value: unknown) {
    requireHr(actor);
    const { afterId, limit } = pageInput(fields(value, ['limit', 'afterId']));
    return page(await this.db.query(pendingSql, [afterId, limit + 1]), limit);
  }
  async photo(actor: Actor, id: number) {
    requireHr(actor);
    const [p] = await this.db.query(photoSelect + ' WHERE p.event_id=?', [id]);
    return p ?? missing();
  }
  async audit(actor: Actor, id: number) {
    requireHr(actor);
    await this.photo(actor, id);
    return {
      items: await this.db.query(
        `SELECT id,actor_employee_id actorEmployeeId,action,${utc('recorded_at')} recordedAt FROM evidence_audit WHERE event_id=? ORDER BY id LIMIT 100`,
        [id],
      ),
    };
  }
  async history(actor: Actor, id: number) {
    requireHr(actor);
    if (
      !(
        await this.db.query(
          'SELECT event_id FROM photo_evidence WHERE event_id=?',
          [id],
        )
      ).length
    )
      missing();
    return {
      items: await this.db.query(
        `SELECT event_id eventId,reviewer_employee_id reviewerEmployeeId,
      decision,reason,${utc('decided_at')} decidedAt FROM evidence_reviews WHERE event_id=?`,
        [id],
      ),
    };
  }
}
