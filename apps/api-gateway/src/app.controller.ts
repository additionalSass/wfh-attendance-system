import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppService } from './app.service.js';
import { AttendanceClient } from './attendance-client.js';
import { serviceUrl } from './service-url.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Inject(AttendanceClient) private readonly attendance: AttendanceClient,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  async health() {
    const workforceUrl = serviceUrl('WORKFORCE');

    try {
      const [workforce, attendance] = await Promise.all([
        fetch(`${workforceUrl}/health`, {
          signal: AbortSignal.timeout(3000),
        }),
        this.attendance.call('/health'),
      ]);

      if (!workforce.ok) {
        throw new Error('Dependent service unavailable');
      }
      return {
        service: 'api-gateway',
        status: 'up',
        dependencies: {
          workforce: await workforce.json(),
          attendance,
        },
      };
    } catch {
      throw new ServiceUnavailableException(
        'A dependent service is unavailable',
      );
    }
  }
}
