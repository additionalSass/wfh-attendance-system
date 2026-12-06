import { setTimeout as delay } from 'node:timers/promises';
import type { PoolConnection } from 'mysql2';
import type { DataSource, QueryRunner } from 'typeorm';
import { AttendanceError, conflict } from './input.js';

export class ReceiptRace extends Error {}
class Busy extends Error {}
export function mysqlCode(error: unknown) {
  return (error as { driverError?: { code?: string } } | null)?.driverError
    ?.code;
}
export async function transaction<T>(
  db: DataSource,
  employeeId: number | undefined,
  work: (tx: QueryRunner) => Promise<T>,
  prepare?: (tx: QueryRunner) => Promise<void>,
  settle?: () => Promise<void>,
): Promise<T> {
  const name =
    employeeId === undefined ? undefined : `attendance:employee:${employeeId}`;
  for (let attempt = 1; ; attempt++) {
    const tx = db.createQueryRunner();
    let locked = false;
    let connection: PoolConnection | undefined;
    try {
      connection = await tx.connect();
      await tx.query(
        "SET SESSION innodb_lock_wait_timeout=2, time_zone='+00:00'",
      );
      if (name) {
        const [r] = await tx.query('SELECT GET_LOCK(?,2) acquired', [name]);
        if (Number(r.acquired) !== 1) throw new Busy();
        locked = true;
      }
      await prepare?.(tx);
      await tx.startTransaction('READ COMMITTED');
      const result = await work(tx);
      await tx.commitTransaction();
      return result;
    } catch (error) {
      if (tx.isTransactionActive) {
        try {
          await tx.rollbackTransaction();
        } catch (rollbackError) {
          connection?.destroy();
          locked = false;
          throw rollbackError;
        }
      }
      const code = mysqlCode(error);
      if (code === 'ER_DUP_ENTRY')
        conflict('DUPLICATE_RECORD', 'Record already exists');
      if (!(
        error instanceof Busy ||
        error instanceof ReceiptRace ||
        code === 'ER_LOCK_DEADLOCK' ||
        code === 'ER_LOCK_WAIT_TIMEOUT'
      ))
        throw error;
      if (attempt === 3)
        throw new AttendanceError(
          503,
          'ATTENDANCE_BUSY',
          'Attendance is busy. Retry with the same key',
        );
    } finally {
      try {
        await settle?.();
        if (locked) await tx.query('SELECT RELEASE_LOCK(?)', [name]);
      } catch {
        // Disconnecting also releases named locks. Preserve the known transaction outcome.
        connection?.destroy();
      } finally {
        await tx.release();
      }
    }
    await delay(10 * attempt);
  }
}
