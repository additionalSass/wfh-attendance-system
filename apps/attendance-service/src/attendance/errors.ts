import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { AttendanceError } from './input.js';
@Catch()
export class AttendanceErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    const payload =
      error instanceof AttendanceError
        ? error.getResponse()
        : {
            statusCode: status,
            code: status < 500 ? 'INVALID_REQUEST' : 'ATTENDANCE_UNAVAILABLE',
            message:
              status < 500 ? 'Invalid request' : 'Attendance is unavailable',
          };
    res.set('Cache-Control', 'no-store').status(status).json(payload);
  }
}
