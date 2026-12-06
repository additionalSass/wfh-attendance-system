import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  createDatabaseOptions,
  databaseEnvFile,
} from '../database/database.config.js';
import { PrivateStorage } from './storage.js';
import { EvidenceMaintenance } from './maintenance.js';
if (existsSync(databaseEnvFile)) loadEnvFile(databaseEnvFile);
const args = process.argv.slice(2);
if (args.some((a) => a !== '--apply' && !/^--batch=[0-9]{1,4}$/u.test(a)))
  throw new Error(
    'Usage: evidence:maintain -- [--apply] [--batch=100] (default dry run)',
  );
const config = new ConfigService();
const db = new DataSource({
  ...createDatabaseOptions(config),
  username: 'attendance_maintenance',
  password: config.getOrThrow<string>('ATTENDANCE_MAINTENANCE_PASSWORD'),
  poolSize: 1,
});
const storage = new PrivateStorage(config.getOrThrow('EVIDENCE_STORAGE_DIR'));
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());
try {
  await storage.initialize();
  await db.initialize();
  const [account] = await db.query('SELECT CURRENT_USER() account');
  if (account.account !== 'attendance_maintenance@%')
    throw new Error('Dedicated maintenance identity required');
  const [role] = await db.query('SELECT CURRENT_ROLE() role');
  if (role.role !== '`attendance_retention`@`%`')
    throw new Error('Dedicated retention role required');
  await db.query('SET ROLE NONE');
  const allowed = new Set([
    'GRANT USAGE ON *.* TO `attendance_maintenance`@`%`',
    'GRANT `attendance_retention`@`%` TO `attendance_maintenance`@`%`',
  ]);
  try {
    const grants = await db.query('SHOW GRANTS FOR CURRENT_USER');
    if (
      grants.some(
        (row: Record<string, string>) => !allowed.has(Object.values(row)[0]),
      )
    )
      throw new Error('Maintenance requires a role-only login');
  } finally {
    await db.query('SET ROLE DEFAULT');
  }
  console.log(
    JSON.stringify(
      await new EvidenceMaintenance(db, storage).run({
        apply: args.includes('--apply'),
        batch: Number(
          args.find((a) => a.startsWith('--batch='))?.slice(8) ?? 100,
        ),
        signal: stop.signal,
      }),
    ),
  );
} finally {
  if (db.isInitialized) await db.destroy();
}
