import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createDatabaseOptions } from '../src/database/database.config.js';
import { EvidencePreparation, sha256 } from '../src/attendance/evidence.js';
import type { Source, PreparedPhoto } from '../src/attendance/evidence.js';
import type { Actor } from '../src/attendance/input.js';

export async function database(runtime: boolean, poolSize = 5) {
  if (
    !process.env.PHASE5_TEST_SERVER ||
    process.env.ATTENDANCE_DB_NAME !== 'attendance_4b_test'
  )
    throw new Error('Disposable runner required');
  const db = new DataSource({
    ...createDatabaseOptions(new ConfigService(), runtime),
    poolSize,
  });
  await db.initialize();
  const [r] = await db.query(
    'SELECT DATABASE() db,@@server_uuid uuid,VERSION() version,CURRENT_USER() account',
  );
  expect(r).toMatchObject({
    db: 'attendance_4b_test',
    uuid: process.env.PHASE5_TEST_SERVER,
    version: expect.stringMatching(/^8\.4\./u),
    account: runtime ? 'attendance_runtime@%' : 'attendance_4b_test@%',
  });
  expect(
    (await db.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'"))[0].Value,
  ).toBeTruthy();
  return db;
}
export class SyntheticPhoto extends EvidencePreparation {
  calls = 0;
  async prepare(bytes: Buffer, source: Source): Promise<PreparedPhoto> {
    this.calls++;
    return {
      source,
      digest: sha256(bytes),
      objectKey: randomBytes(16),
      byteSize: bytes.length,
      width: 8,
      height: 8,
      mediaType: 'image/png',
      storageState: 'STORED',
      validationState: 'PASSED',
      envelopeVersion: 1,
      keyId: 'synthetic-test-only',
    };
  }
}
export const employee = (id: number): Actor => ({
  id,
  departmentId: 3,
  workTimezone: 'Asia/Jayapura',
  role: 'EMPLOYEE',
  isActive: true,
});
export const admin: Actor = { ...employee(90000), role: 'HR_ADMIN' };
export const bytes = Buffer.from('isolated fixture');
export const allDay = {
  code: 'ALLDAY',
  version: 1,
  localStart: '00:00:00',
  localEnd: '00:00:00',
  endDayOffset: 1,
  graceMinutes: 5,
};
