import { LocationService } from './location.js';
import type { Located } from './location.js';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, QueryRunner } from 'typeorm';
import {
  conflict,
  choice,
  fields,
  invalid,
  missing,
  requireHr,
} from './input.js';
import type { Actor } from './input.js';
import {
  EvidencePreparation,
  fingerprint,
  punchInput,
  requestKey,
  verifyPrepared,
} from './evidence.js';
import type { PreparedPhoto } from './evidence.js';
import { replay, record } from './receipts.js';
import { currentOccurrences, dbNow, resolvePunch, utc } from './schedule.js';
import { transaction } from './transaction.js';

async function checkInSession(
  tx: QueryRunner,
  actor: Actor,
  input: ReturnType<typeof punchInput>,
) {
  const now = await dbNow(tx);
  const o = resolvePunch(
    await currentOccurrences(tx, actor.id, now),
    now,
    input.workDate,
    input.expectedWorkTimezone,
  );
  // The employee lock excludes both first-session and assignment writers, even on an empty range.
  const [existing] = await tx.query(
    'SELECT id FROM attendance_sessions WHERE employee_id=? AND work_date=? FOR SHARE',
    [actor.id, o.workDate],
  );
  if (existing) return { id: Number(existing.id), workDate: o.workDate };
  const r = await tx.query(
    `INSERT INTO attendance_sessions (employee_id,work_date,assignment_id,policy_version_id,
    department_id,work_timezone,grace_minutes,planned_start_utc,planned_end_utc) VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      actor.id,
      o.workDate,
      o.assignmentId,
      o.policyVersionId,
      actor.departmentId,
      o.workTimezone,
      o.graceMinutes,
      o.plannedStartUtc.slice(0, -1),
      o.plannedEndUtc.slice(0, -1),
    ],
  );
  return { id: Number(r.insertId), workDate: o.workDate };
}
async function checkoutSession(tx: QueryRunner, actor: Actor, id: number) {
  if (
    !(
      await tx.query(
        'SELECT id FROM attendance_sessions WHERE employee_id=? AND id=? FOR SHARE',
        [actor.id, id],
      )
    ).length
  )
    missing();
  if (
    !(
      await tx.query(
        "SELECT id FROM attendance_events WHERE session_id=? AND event_type='CHECK_IN'",
        [id],
      )
    ).length
  )
    conflict('CHECK_IN_REQUIRED', 'Session has no check-in');
  return { id, workDate: undefined };
}
export function reviewEligible(row: {
  source: string;
  validation_state: string;
  storage_state: string;
  unexpired: number | string;
}) {
  if (
    row.source !== 'MANUAL' ||
    row.validation_state !== 'PASSED' ||
    row.storage_state !== 'STORED' ||
    !Number(row.unexpired)
  )
    conflict(
      'EVIDENCE_INELIGIBLE',
      'A decision requires available, validated manual evidence',
    );
}

@Injectable()
export class AttendanceWrites {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(EvidencePreparation) private readonly evidence: EvidencePreparation,
    @Inject(LocationService)
    private readonly locations: LocationService = new LocationService(),
  ) {}
  async punch(
    actor: Actor,
    operation: 'CHECK_IN' | 'CHECK_OUT',
    key: unknown,
    query: unknown,
    bytes: unknown,
    locationHeader?: unknown,
    clientIp?: string,
  ) {
    const input = punchInput(operation, query, bytes, locationHeader);
    const receipt = {
      actorId: actor.id,
      operation,
      key: requestKey(key),
      hash: input.hash,
    };
    let prepared: PreparedPhoto | undefined;
    let location: Located | undefined;
    let intendedWorkDate: string | undefined;
    return transaction(
      this.db,
      actor.id,
      async (tx) => {
        const previous = await replay(tx, receipt);
        if (previous) return previous;
        const session =
          operation === 'CHECK_IN'
            ? await checkInSession(tx, actor, input)
            : await checkoutSession(tx, actor, input.sessionId!);
        if (operation === 'CHECK_IN' && session.workDate !== intendedWorkDate)
          conflict('SHIFT_CHANGED', 'Shift changed during submission');
        if (
          (
            await tx.query(
              'SELECT id FROM attendance_events WHERE session_id=? AND event_type=?',
              [session.id, operation],
            )
          ).length
        )
          conflict('PUNCH_EXISTS', 'This punch is already recorded');

        verifyPrepared(prepared!, input);
        const event = await tx.query(
          `INSERT INTO attendance_events (session_id,event_type,location_status,location_source,latitude,longitude,accuracy_meters,
            location_captured_at,location_address,geocode_status,geocode_provider) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [
            session.id,
            operation,
            location!.status,
            location!.source,
            location!.latitude,
            location!.longitude,
            location!.accuracyMeters,
            location!.capturedAt?.replace('T', ' ').replace('Z', '') ?? null,
            location!.address,
            location!.geocodeStatus,
            location!.provider,
          ],
        );
        const id = Number(event.insertId);
        if (operation === 'CHECK_IN') {
          const [row] = await tx.query(
            `SELECT ${utc('submitted_at')} instant FROM attendance_events WHERE id=?`,
            [id],
          );
          const official = resolvePunch(
            await currentOccurrences(tx, actor.id, row.instant),
            row.instant,
            input.workDate,
            input.expectedWorkTimezone,
          );
          if (official.workDate !== session.workDate)
            conflict('SHIFT_CHANGED', 'Shift changed during submission');
        } else {
          const [ordered] = await tx.query(
            `SELECT co.submitted_at>=ci.submitted_at ok FROM attendance_events co
          JOIN attendance_events ci ON ci.session_id=co.session_id AND ci.event_type='CHECK_IN' WHERE co.id=?`,
            [id],
          );
          if (!Number(ordered.ok))
            conflict('CLOCK_ORDER', 'Checkout precedes check-in');
        }
        const p = prepared!;
        await tx.query(
          `INSERT INTO photo_evidence (event_id,object_key,source,media_type,byte_size,width_px,height_px,
        validation_state,storage_state,envelope_version,key_id,expires_at)
        SELECT id,?,?,?,?,?,?,?,?,?,?,submitted_at+INTERVAL 30 DAY FROM attendance_events WHERE id=?`,
          [
            p.objectKey,
            p.source,
            p.mediaType,
            p.byteSize,
            p.width,
            p.height,
            p.validationState,
            p.storageState,
            p.envelopeVersion,
            p.keyId,
            id,
          ],
        );
        return record(tx, receipt, id);
      },
      async (tx) => {
        if (await replay(tx, receipt)) return;
        // Employee serialization stays held; no InnoDB transaction/row lock spans inference.
        if (operation === 'CHECK_IN') {
          const now = await dbNow(tx);
          const occurrence = resolvePunch(
            await currentOccurrences(tx, actor.id, now),
            now,
            input.workDate,
            input.expectedWorkTimezone,
          );
          intendedWorkDate = occurrence.workDate;
          const existing = await tx.query(
            "SELECT e.id FROM attendance_sessions s JOIN attendance_events e ON e.session_id=s.id AND e.event_type='CHECK_IN' WHERE s.employee_id=? AND s.work_date=?",
            [actor.id, occurrence.workDate],
          );
          if (existing.length)
            conflict('PUNCH_EXISTS', 'This punch is already recorded');
        } else {
          await checkoutSession(tx, actor, input.sessionId!);
          if (
            (
              await tx.query(
                "SELECT id FROM attendance_events WHERE session_id=? AND event_type='CHECK_OUT'",
                [input.sessionId],
              )
            ).length
          )
            conflict('PUNCH_EXISTS', 'This punch is already recorded');
        }
        prepared ??= await this.evidence.prepare(input.bytes, input.source, tx);
        location ??= await this.locations.locate(input.location, clientIp);
      },
      async () => {
        if (prepared) {
          await this.evidence.settle(prepared);
          prepared = undefined;
        }
      },
    );
  }
  async review(actor: Actor, id: number, key: unknown, body: unknown) {
    requireHr(actor);
    const b = fields(body, ['decision', 'reason']);
    const decision = choice(b.decision, 'decision', [
      'APPROVED',
      'REJECTED',
    ] as const);
    if (
      typeof b.reason !== 'string' ||
      !b.reason.trim() ||
      Array.from(b.reason.trim()).length > 500
    )
      invalid('reason');
    const reason = b.reason.trim();
    const receipt = {
      actorId: actor.id,
      operation: 'REVIEW' as const,
      key: requestKey(key),
      hash: fingerprint('REVIEW', [id, decision, reason]),
    };
    return transaction(this.db, undefined, async (tx) => {
      const previous = await replay(tx, receipt);
      if (previous) return previous;
      const [photo] = await tx.query(
        `SELECT * FROM photo_evidence WHERE event_id=? FOR UPDATE`,
        [id],
      );
      if (!photo) missing();
      // A concurrent reviewer may have committed while we waited for the row.
      const winner = await replay(tx, receipt);
      if (winner) return winner;
      requireHr(actor);
      if (
        (
          await tx.query(
            'SELECT event_id FROM evidence_reviews WHERE event_id=?',
            [id],
          )
        ).length
      )
        conflict('REVIEW_FINAL', 'Evidence already has a final decision');
      const [time] = await tx.query(
        'SELECT expires_at>UTC_TIMESTAMP(6) unexpired FROM photo_evidence WHERE event_id=?',
        [id],
      );
      reviewEligible({ ...photo, ...time });
      await this.evidence.assertAvailable(photo);
      await tx.query(
        `INSERT INTO evidence_reviews (event_id,reviewer_employee_id,decision,reason) VALUES (?,?,?,?)`,
        [id, actor.id, decision, reason],
      );
      const [valid] = await tx.query(
        `SELECT decided_at<expires_at ok FROM evidence_reviews JOIN photo_evidence USING(event_id) WHERE event_id=?`,
        [id],
      );
      if (!Number(valid.ok))
        conflict('EVIDENCE_INELIGIBLE', 'Photo expired during review');
      await tx.query(
        "INSERT INTO evidence_audit (event_id,actor_employee_id,action) VALUES (?,?,'REVIEW_DECIDED')",
        [id, actor.id],
      );
      return record(tx, receipt, id);
    });
  }
}
