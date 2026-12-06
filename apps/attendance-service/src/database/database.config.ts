import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigService } from '@nestjs/config';
import type { DataSourceOptions } from 'typeorm';
import {
  AttendanceSession,
  ShiftAssignment,
  ShiftPolicyVersion,
} from './entities/schedule.entity.js';
import {
  AttendanceEvent,
  PhotoEvidence,
  EvidenceReview,
  AttendanceReceipt,
  EvidenceAudit,
} from './entities/evidence.entity.js';
import { AttendanceFoundation1796428802000 } from './migrations/1796428802000-attendance-foundation.js';

import { AddAttendanceLocation1796428803000 } from './migrations/1796428803000-add-attendance-location.js';

export const databaseEnvFile = fileURLToPath(
  new URL('../../../../.env', import.meta.url),
);
const databaseCaFile = new URL(
  '../../../../secrets/mysql-ca.pem',
  import.meta.url,
);

export function createDatabaseOptions(
  config: ConfigService,
  runtime = false,
): Extract<DataSourceOptions, { type: 'mysql' | 'mariadb' }> {
  return {
    type: 'mysql',
    host: config.getOrThrow<string>('MYSQL_HOST'),
    port: Number(config.getOrThrow('MYSQL_PORT')),
    username: runtime
      ? 'attendance_runtime'
      : config.getOrThrow<string>('ATTENDANCE_DB_USER'),
    password: config.getOrThrow<string>(
      runtime ? 'ATTENDANCE_RUNTIME_PASSWORD' : 'ATTENDANCE_DB_PASSWORD',
    ),
    database: config.getOrThrow<string>('ATTENDANCE_DB_NAME'),
    timezone: 'Z',
    dateStrings: ['DATE'],
    entities: [
      ShiftPolicyVersion,
      ShiftAssignment,
      AttendanceSession,
      AttendanceEvent,
      PhotoEvidence,
      EvidenceReview,
      AttendanceReceipt,
      EvidenceAudit,
    ],
    migrations: [
      AttendanceFoundation1796428802000,
      AddAttendanceLocation1796428803000,
    ],
    migrationsTransactionMode: 'none',
    migrationsRun: false,
    synchronize: false,
    logging: false,
    poolSize: 5,
    ssl: {
      ca: readFileSync(
        config.get<string>('ATTENDANCE_DB_CA_FILE') ?? databaseCaFile,
        'utf8',
      ),
      rejectUnauthorized: true,
      verifyIdentity: false,
    },
  };
}
