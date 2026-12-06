import type { QueryRunner } from 'typeorm';
import { AttendanceError, conflict } from './input.js';
import type { Operation } from './evidence.js';
import { utc } from './schedule.js';
import { mysqlCode, ReceiptRace } from './transaction.js';

interface ReceiptKey<O extends Operation> {
  actorId: number;
  operation: O;
  key: Buffer;
  hash: Buffer;
}
export interface PunchResult {
  eventId: number;
  sessionId: number;
  eventType: 'CHECK_IN' | 'CHECK_OUT';
  submittedAt: string;
}
export interface ReviewResult {
  eventId: number;
  reviewerEmployeeId: number;
  decision: 'APPROVED' | 'REJECTED';
  reason: string;
  decidedAt: string;
}
type Result<O extends Operation> = O extends 'REVIEW'
  ? ReviewResult
  : PunchResult;
async function result<O extends Operation>(
  tx: QueryRunner,
  receipt: ReceiptKey<O>,
  eventId: number,
): Promise<Result<O>> {
  const rows =
    receipt.operation === 'REVIEW'
      ? await tx.query(
          `SELECT event_id eventId, reviewer_employee_id reviewerEmployeeId,
        decision,reason,${utc('decided_at')} decidedAt FROM evidence_reviews
        WHERE event_id=? AND reviewer_employee_id=?`,
          [eventId, receipt.actorId],
        )
      : await tx.query(
          `SELECT e.id eventId, e.session_id sessionId,e.event_type eventType,
        ${utc('e.submitted_at')} submittedAt FROM attendance_events e JOIN attendance_sessions s ON s.id=e.session_id
        WHERE e.id=? AND s.employee_id=? AND e.event_type=?`,
          [eventId, receipt.actorId, receipt.operation],
        );
  if (!rows[0])
    throw new AttendanceError(
      503,
      'RESULT_UNAVAILABLE',
      'The original result could not be verified',
    );
  return rows[0];
}
export async function replay<O extends Operation>(
  tx: QueryRunner,
  receipt: ReceiptKey<O>,
) {
  const [row] = await tx.query(
    `SELECT result_event_id, payload_fingerprint,expires_at<=UTC_TIMESTAMP(6) expired
    FROM attendance_receipts WHERE actor_employee_id=? AND operation=? AND request_key=?`,
    [receipt.actorId, receipt.operation, receipt.key],
  );
  if (!row) return undefined;
  if (Number(row.expired))
    conflict('RECEIPT_EXPIRED', 'The supported retry window has ended');
  if (!receipt.hash.equals(row.payload_fingerprint))
    conflict('KEY_CONFLICT', 'Request key was used with different input');
  return result(tx, receipt, row.result_event_id);
}
export async function record<O extends Operation>(
  tx: QueryRunner,
  receipt: ReceiptKey<O>,
  eventId: number,
) {
  try {
    await tx.query(
      `INSERT INTO attendance_receipts
      (actor_employee_id,operation,request_key,payload_fingerprint,result_event_id,expires_at)
      VALUES (?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 24 HOUR)`,
      [receipt.actorId, receipt.operation, receipt.key, receipt.hash, eventId],
    );
  } catch (error) {
    if (mysqlCode(error) === 'ER_DUP_ENTRY') throw new ReceiptRace();
    throw error;
  }
  return result(tx, receipt, eventId);
}
