import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD, APP_FILTER } from '@nestjs/core';
import { GatewayPeer, HrGuard, IdentityGuard } from './attendance/access.js';
import { AttendanceErrors } from './attendance/errors.js';
import { EmployeeAttendance, HrAttendance } from './attendance/controllers.js';
import { AttendanceReads } from './attendance/attendance-reads.js';
import { LocationService } from './attendance/location.js';
import { AttendanceWrites } from './attendance/attendance-writes.js';
import { Scheduling } from './attendance/schedule.js';
import { EvidencePreparation } from './attendance/evidence.js';
import { PhotoEvidenceService } from './evidence/service.js';
import { RuntimeGrants } from './database/runtime-grants.js';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import {
  createDatabaseOptions,
  databaseEnvFile,
} from './database/database.config.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: databaseEnvFile,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        ...createDatabaseOptions(config, true),
        retryAttempts: 3,
        retryDelay: 2000,
      }),
    }),
  ],
  controllers: [AppController, EmployeeAttendance, HrAttendance],
  providers: [
    AppService,
    RuntimeGrants,
    AttendanceReads,
    AttendanceWrites,
    LocationService,
    Scheduling,
    IdentityGuard,
    HrGuard,
    { provide: APP_GUARD, useClass: GatewayPeer },
    { provide: APP_FILTER, useClass: AttendanceErrors },
    { provide: EvidencePreparation, useClass: PhotoEvidenceService },
  ],
})
export class AppModule {}
