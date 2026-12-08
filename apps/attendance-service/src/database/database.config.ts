import { isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigService } from '@nestjs/config';
import type { DataSourceOptions } from 'typeorm';
import {
  AttendanceSession,
  ShiftAssignment,
  ShiftAssignmentTimezone,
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
import { AddAssignmentTimezones1796428804000 } from './migrations/1796428804000-add-assignment-timezones.js';

export const databaseEnvFile = fileURLToPath(
  new URL('../../../../.env', import.meta.url),
);
const databaseCaFile = new URL(
  '../../../../secrets/mysql-ca.pem',
  import.meta.url,
);

export function createDatabaseOptions(
  config: ConfigService,
  runtime: boolean | 'maintenance' = false,
): Extract<DataSourceOptions, { type: 'mysql' | 'mariadb' }> {
  const host = config.getOrThrow<string>('MYSQL_HOST');
  const verifyIdentity =
    config.get('NODE_ENV') === 'production' ||
    config.get('MYSQL_VERIFY_IDENTITY') === 'true';
  if (verifyIdentity && isIP(host))
    throw new Error('Use the DNS name on the MySQL certificate');
  const credentials =
    runtime === 'maintenance'
      ? {
          username: 'attendance_maintenance',
          passwordName: 'ATTENDANCE_MAINTENANCE_PASSWORD',
        }
      : runtime
        ? {
            username: 'attendance_runtime',
            passwordName: 'ATTENDANCE_RUNTIME_PASSWORD',
          }
        : {
            username: config.getOrThrow<string>('ATTENDANCE_DB_USER'),
            passwordName: 'ATTENDANCE_DB_PASSWORD',
          };
  return {
    type: 'mysql',
    host,
    port: Number(config.getOrThrow('MYSQL_PORT')),
    username: credentials.username,
    password: config.getOrThrow<string>(credentials.passwordName),
    database: config.getOrThrow<string>('ATTENDANCE_DB_NAME'),
    timezone: 'Z',
    dateStrings: ['DATE'],
    entities: [
      ShiftPolicyVersion,
      ShiftAssignment,
      ShiftAssignmentTimezone,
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
      AddAssignmentTimezones1796428804000,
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
      verifyIdentity,
    },
  };
}
