import type { Response } from 'express';
import { EvidencePreparation } from './evidence.js';
import {
  Body,
  Res,
  StreamableFile,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentActor, HrGuard, IdentityGuard } from './access.js';
import { AttendanceReads } from './attendance-reads.js';
import { AttendanceWrites } from './attendance-writes.js';
import { choice, integer, zones } from './input.js';
import type { Actor } from './input.js';
import { Scheduling } from './schedule.js';

@Controller('internal/attendance')
@UseGuards(IdentityGuard)
export class EmployeeAttendance {
  constructor(
    @Inject(AttendanceReads) private readonly read: AttendanceReads,
    @Inject(AttendanceWrites) private readonly write: AttendanceWrites,
  ) {}
  @Get('current')
  current(@CurrentActor() actor: Actor) {
    return this.read.current(actor);
  }
  @Get('history')
  history(@CurrentActor() actor: Actor, @Query() q: unknown) {
    return this.read.list(actor, false, q);
  }
  @Get('sessions/:id')
  detail(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.read.detail(actor, false, integer(id, 'sessionId'));
  }
  @Post('check-in')
  @HttpCode(200)
  checkIn(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') key: string,
    @Query() q: unknown,
    @Body() b: unknown,
    @Headers('x-attendance-location') location: unknown,
    @Headers('x-attendance-client-ip') clientIp: string,
  ) {
    return this.write.punch(actor, 'CHECK_IN', key, q, b, location, clientIp);
  }
  @Post('check-out')
  @HttpCode(200)
  checkOut(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') key: string,
    @Query() q: unknown,
    @Body() b: unknown,
    @Headers('x-attendance-location') location: unknown,
    @Headers('x-attendance-client-ip') clientIp: string,
  ) {
    return this.write.punch(actor, 'CHECK_OUT', key, q, b, location, clientIp);
  }
}
@Controller('internal/hr/attendance')
@UseGuards(IdentityGuard, HrGuard)
export class HrAttendance {
  constructor(
    @Inject(AttendanceReads) private readonly read: AttendanceReads,
    @Inject(AttendanceWrites) private readonly write: AttendanceWrites,
    @Inject(Scheduling) private readonly schedule: Scheduling,
    @Inject(EvidencePreparation) private readonly evidence: EvidencePreparation,
  ) {}
  @Get()
  list(@CurrentActor() a: Actor, @Query() q: unknown) {
    return this.read.list(a, true, q);
  }
  @Get('sessions/:id')
  detail(@CurrentActor() a: Actor, @Param('id') id: string) {
    return this.read.detail(a, true, integer(id, 'sessionId'));
  }
  @Get('evidence/pending')
  pending(@CurrentActor() a: Actor, @Query() q: unknown) {
    return this.read.pending(a, q);
  }
  @Get('evidence/:id')
  photo(@CurrentActor() a: Actor, @Param('id') id: string) {
    return this.read.photo(a, integer(id, 'eventId'));
  }
  @Get('evidence/:id/photo')
  async content(
    @CurrentActor() a: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const bytes = await this.evidence.retrieve(a, integer(id, 'eventId'));
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline; filename="attendance-evidence.jpg"',
    });
    return new StreamableFile(bytes, { type: 'image/jpeg' });
  }
  @Get('evidence/:id/audit')
  audit(@CurrentActor() a: Actor, @Param('id') id: string) {
    return this.read.audit(a, integer(id, 'eventId'));
  }
  @Get('evidence/:id/reviews')
  reviews(@CurrentActor() a: Actor, @Param('id') id: string) {
    return this.read.history(a, integer(id, 'eventId'));
  }
  @Post('evidence/:id/review')
  @HttpCode(200)
  review(
    @CurrentActor() a: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
    @Body() b: unknown,
  ) {
    return this.write.review(a, integer(id, 'eventId'), key, b);
  }
  @Get('policies')
  policies(@Query() q: unknown) {
    return this.schedule.policies(q);
  }
  @Post('policies')
  publish(@Body() b: unknown) {
    return this.schedule.publish(b);
  }
  @Get('employees/:employeeId/assignments')
  assignments(@Param('employeeId') id: string, @Query() q: unknown) {
    return this.schedule.list(integer(id, 'employeeId'), q);
  }
  @Post('employees/:employeeId/assignments')
  assign(
    @Param('employeeId') id: string,
    @Headers('x-assignment-zone') zone: string,
    @Body() b: unknown,
  ) {
    return this.schedule.assign(
      integer(id, 'employeeId'),
      choice(zone, 'verified employee timezone', zones),
      b,
    );
  }
  @Post('employees/:employeeId/assignments/:id/close')
  @HttpCode(200)
  close(
    @Param('employeeId') employee: string,
    @Param('id') id: string,
    @Body() b: unknown,
  ) {
    return this.schedule.close(
      integer(employee, 'employeeId'),
      integer(id, 'assignmentId'),
      b,
    );
  }
  @Get('employees/:employeeId/assignments/:id/timezones')
  timezones(
    @Param('employeeId') employee: string,
    @Param('id') assignment: string,
    @Query() query: unknown,
  ) {
    return this.schedule.timezones(
      integer(employee, 'employeeId'),
      integer(assignment, 'assignmentId'),
      query,
    );
  }
  @Post('employees/:employeeId/assignments/:id/timezones')
  setTimezone(
    @Param('employeeId') employee: string,
    @Param('id') assignment: string,
    @Body() body: unknown,
  ) {
    return this.schedule.setTimezone(
      integer(employee, 'employeeId'),
      integer(assignment, 'assignmentId'),
      body,
    );
  }
  @Post('employees/:employeeId/assignments/:id/timezones/:timezoneId/close')
  @HttpCode(200)
  closeTimezone(
    @Param('employeeId') employee: string,
    @Param('id') assignment: string,
    @Param('timezoneId') timezone: string,
    @Body() body: unknown,
  ) {
    return this.schedule.closeTimezone(
      integer(employee, 'employeeId'),
      integer(assignment, 'assignmentId'),
      integer(timezone, 'timezoneId'),
      body,
    );
  }
}
