import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuthController } from './workforce/auth.controller.js';
import { AuthLimits } from './workforce/auth-limits.js';
import { AuthService } from './workforce/auth.service.js';
import { EmployeesController } from './workforce/employees.controller.js';
import { EmployeesService } from './workforce/employees.service.js';
import { HrAdminGuard, InternalGuard } from './workforce/internal-access.js';
import { ResetMailer } from './workforce/reset-mailer.js';
import { WorkforceErrors } from './workforce/workforce-errors.js';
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
        ...createDatabaseOptions(config),
        retryAttempts: 3,
        retryDelay: 2000,
      }),
    }),
  ],
  controllers: [AppController, AuthController, EmployeesController],
  providers: [
    AppService,
    AuthService,
    AuthLimits,
    EmployeesService,
    HrAdminGuard,
    InternalGuard,
    ResetMailer,
    { provide: APP_FILTER, useClass: WorkforceErrors },
  ],
})
export class AppModule {}
