import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createDatabaseOptions, databaseEnvFile } from './database.config.js';

if (existsSync(databaseEnvFile)) {
  loadEnvFile(databaseEnvFile);
}

export default new DataSource(createDatabaseOptions(new ConfigService()));
