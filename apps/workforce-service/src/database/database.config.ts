import { isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigService } from '@nestjs/config';
import type { DataSourceOptions } from 'typeorm';
import { Department } from './entities/department.entity.js';
import { Employee } from './entities/employee.entity.js';
import { Session } from './entities/session.entity.js';
import { PasswordReset } from './entities/password-reset.entity.js';
import { AddPasswordResets1796428801000 } from './migrations/1796428801000-add-password-resets.js';
import { InitialWorkforceSchema1796428800000 } from './migrations/1796428800000-initial-workforce-schema.js';

export const databaseEnvFile = fileURLToPath(
  new URL('../../../../.env', import.meta.url),
);
const databaseCaFile = new URL(
  '../../../../secrets/mysql-ca.pem',
  import.meta.url,
);

export function createDatabaseOptions(
  config: ConfigService,
): DataSourceOptions {
  const host = config.getOrThrow<string>('MYSQL_HOST');
  const verifyIdentity =
    config.get('NODE_ENV') === 'production' ||
    config.get('MYSQL_VERIFY_IDENTITY') === 'true';
  if (verifyIdentity && isIP(host))
    throw new Error('Use the DNS name on the MySQL certificate');
  return {
    type: 'mysql',
    host,
    port: Number(config.getOrThrow('MYSQL_PORT')),
    username: config.getOrThrow<string>('WORKFORCE_DB_USER'),
    password: config.getOrThrow<string>('WORKFORCE_DB_PASSWORD'),
    database: config.getOrThrow<string>('WORKFORCE_DB_NAME'),
    timezone: 'Z',
    entities: [Department, Employee, Session, PasswordReset],
    migrations: [
      InitialWorkforceSchema1796428800000,
      AddPasswordResets1796428801000,
    ],
    migrationsTransactionMode: 'none',
    migrationsRun: false,
    synchronize: false,
    logging: false,
    poolSize: 5,
    ssl: {
      ca: readFileSync(
        config.get<string>('WORKFORCE_DB_CA_FILE') ?? databaseCaFile,
        'utf8',
      ),
      rejectUnauthorized: true,
      verifyIdentity,
    },
  };
}
