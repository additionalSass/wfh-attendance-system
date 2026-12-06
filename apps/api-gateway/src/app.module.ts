import { GatewayAttendance } from './attendance.controller.js';
import { AttendanceClient } from './attendance-client.js';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { BrowserRequestGuard } from './browser-session.js';
import { RequestErrors } from './request-errors.js';
import { WorkforceClient } from './workforce-client.js';
import { WorkforceController } from './workforce.controller.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  imports: [],
  controllers: [AppController, WorkforceController, GatewayAttendance],
  providers: [
    AppService,
    AttendanceClient,
    WorkforceClient,
    BrowserRequestGuard,
    { provide: APP_FILTER, useClass: RequestErrors },
  ],
})
export class AppModule {}
