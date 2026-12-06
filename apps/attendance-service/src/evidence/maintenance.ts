import type { DataSource, QueryRunner } from 'typeorm';
import { PrivateStorage } from './storage.js';
import { objectLock } from './service.js';
export const metadataEligible = `TIMESTAMPADD(HOUR,-(CASE s.work_timezone WHEN 'Asia/Jakarta' THEN 7 WHEN 'Asia/Makassar' THEN 8 WHEN 'Asia/Jayapura' THEN 9 END),CAST(DATE_ADD(s.work_date,INTERVAL 12 MONTH) AS DATETIME))<=UTC_TIMESTAMP(6)`;
const independent = `NOT EXISTS(SELECT 1 FROM attendance_events e JOIN photo_evidence p ON p.event_id=e.id WHERE e.session_id=s.id AND p.storage_state<>'PURGED') AND NOT EXISTS(SELECT 1 FROM attendance_events e JOIN attendance_receipts r ON r.result_event_id=e.id WHERE e.session_id=s.id)`;
export class EvidenceMaintenance {
  constructor(
    private readonly db: DataSource,
    private readonly storage: PrivateStorage,
  ) {}
  async run(options: {
    apply: boolean;
    batch: number;
    orphanAgeMs?: number;
    orphanShard?: string;
    signal?: AbortSignal;
  }) {
    if (
      !Number.isInteger(options.batch) ||
      options.batch < 1 ||
      options.batch > 1000
    )
      throw new Error('Batch must be 1–1000');
    const age = options.orphanAgeMs ?? 3600000;
    if (age < 3600000)
      throw new Error('Orphan grace must be at least one hour');
    const tx = this.db.createQueryRunner();
    const counts = {
      expiredPhotos: 0,
      expiredReceipts: 0,
      eligibleSessions: 0,
      abandonedObjects: 0,
      missingObjects: 0,
      failures: 0,
      scannedObjects: 0,
    };
    try {
      const [lock] = await tx.query(
        "SELECT GET_LOCK('attendance:maintenance',0) acquired",
      );
      if (Number(lock.acquired) !== 1)
        throw new Error('Another maintenance operation is active');
      const receipts = await tx.query(
        'SELECT actor_employee_id,operation,request_key FROM attendance_receipts WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT ?',
        [options.batch],
      );
      counts.expiredReceipts = receipts.length;
      if (options.apply && !options.signal?.aborted) {
        const removed = await tx.query(
          'DELETE FROM attendance_receipts WHERE expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT ?',
          [options.batch],
        );
        counts.expiredReceipts = Number(removed.affectedRows);
      }
      const photos = await tx.query(
        "SELECT event_id FROM photo_evidence WHERE storage_state='STORED' AND expires_at<=UTC_TIMESTAMP(6) ORDER BY expires_at LIMIT ?",
        [options.batch],
      );
      for (const row of photos) {
        if (options.signal?.aborted) return counts;
        try {
          await this.atomic(tx, async () => {
            const [p] = await tx.query(
              'SELECT *,expires_at<=UTC_TIMESTAMP(6) expired FROM photo_evidence WHERE event_id=? FOR UPDATE',
              [row.event_id],
            );
            if (!p || p.storage_state !== 'STORED' || !Number(p.expired))
              return;
            counts.expiredPhotos++;
            if (!options.apply) return;
            try {
              await this.storage.read(p.object_key.toString('hex'));
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
              counts.missingObjects++;
            }
            await this.storage.delete(p.object_key.toString('hex'));
            await tx.query(
              "UPDATE photo_evidence SET storage_state='PURGED' WHERE event_id=?",
              [p.event_id],
            );
          });
        } catch {
          counts.failures++;
        }
      }
      const sessions = await tx.query(
        'SELECT s.id,s.employee_id FROM attendance_sessions s WHERE ' +
          metadataEligible +
          ' AND ' +
          independent +
          ' ORDER BY s.work_date LIMIT ?',
        [options.batch],
      );
      for (const s of sessions) {
        if (options.signal?.aborted) return counts;
        const name = 'attendance:employee:' + s.employee_id;
        const [lock] = await tx.query('SELECT GET_LOCK(?,0) acquired', [name]);
        if (Number(lock.acquired) !== 1) continue;
        try {
          await this.atomic(tx, async () => {
            const eligible = await tx.query(
              'SELECT s.id FROM attendance_sessions s WHERE s.id=? AND ' +
                metadataEligible +
                ' AND ' +
                independent +
                ' FOR UPDATE',
              [s.id],
            );
            if (!eligible.length) return;
            counts.eligibleSessions++;
            if (!options.apply) return;
            for (const table of [
              'evidence_audit',
              'evidence_reviews',
              'photo_evidence',
            ])
              await tx.query(
                'DELETE dependent FROM ' +
                  table +
                  ' dependent JOIN attendance_events e ON e.id=dependent.event_id WHERE e.session_id=?',
                [s.id],
              );
            await tx.query('DELETE FROM attendance_events WHERE session_id=?', [
              s.id,
            ]);
            await tx.query('DELETE FROM attendance_sessions WHERE id=?', [
              s.id,
            ]);
          });
        } finally {
          await tx.query('SELECT RELEASE_LOCK(?)', [name]);
        }
      }
      // Rotate over 256 shards across invocations; active object locks prevent publication races.
      const seen = new Set<string>();
      for await (const f of this.storage.candidates(
        options.orphanShard ?? (await this.storage.nextShard(options.apply)),
      )) {
        if (
          options.signal?.aborted ||
          counts.scannedObjects++ >= options.batch * 100
        )
          break;
        if (seen.has(f.id) || Date.now() - f.modified < age) continue;
        seen.add(f.id);
        const name = objectLock(f.id),
          [lock] = await tx.query('SELECT GET_LOCK(?,0) acquired', [name]);
        if (Number(lock.acquired) !== 1) continue;
        try {
          const referenced = await tx.query(
            'SELECT event_id FROM photo_evidence WHERE object_key=?',
            [Buffer.from(f.id, 'hex')],
          );
          if (referenced.length && options.apply) {
            // A crash after publication may leave a second hard link; never discard the only copy.
            try {
              await this.storage.read(f.id);
              await this.storage.discardStaging(f.id);
            } catch {
              counts.failures++;
            }
          }
          if (!referenced.length) {
            counts.abandonedObjects++;
            if (options.apply) await this.storage.delete(f.id);
          }
        } finally {
          await tx.query('SELECT RELEASE_LOCK(?)', [name]);
        }
        if (counts.abandonedObjects >= options.batch) break;
      }
      return counts;
    } finally {
      try {
        await tx.query("SELECT RELEASE_LOCK('attendance:maintenance')");
      } finally {
        await tx.release();
      }
    }
  }
  private async atomic(tx: QueryRunner, work: () => Promise<void>) {
    await tx.startTransaction('READ COMMITTED');
    try {
      await work();
      await tx.commitTransaction();
    } catch (e) {
      if (tx.isTransactionActive) await tx.rollbackTransaction();
      throw e;
    }
  }
}
