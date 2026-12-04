import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigService } from '@nestjs/config';
import type { DataSourceOptions } from 'typeorm';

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
  return {
    type: 'mysql',
    host: config.getOrThrow<string>('MYSQL_HOST'),
    port: Number(config.getOrThrow('MYSQL_PORT')),
    username: config.getOrThrow<string>('ATTENDANCE_DB_USER'),
    password: config.getOrThrow<string>('ATTENDANCE_DB_PASSWORD'),
    database: config.getOrThrow<string>('ATTENDANCE_DB_NAME'),
    timezone: 'Z',
    entities: [],
    migrations: [],
    migrationsTransactionMode: 'none',
    migrationsRun: false,
    synchronize: false,
    logging: false,
    poolSize: 5,
    ssl: {
      ca: readFileSync(databaseCaFile, 'utf8'),
      rejectUnauthorized: true,
      verifyIdentity: false,
    },
  };
}
