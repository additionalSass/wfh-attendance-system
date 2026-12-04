import { Controller, Get, ServiceUnavailableException} from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
  
  @Get('health')
  async health() {
    const workforceUrl = process.env.WORKFORCE_URL ?? 'http://127.0.0.1:3001';
    const attendanceUrl = process.env.ATTENDANCE_URL ?? 'http://127.0.0.1:3002';
    
    try {
      const [workforce, attendance] = await Promise.all([
        fetch(`${workforceUrl}/health`, {
          signal: AbortSignal.timeout(3000),
        }),
        fetch(`${attendanceUrl}/health`, {
          signal: AbortSignal.timeout(3000),
        }),
      ]);

      if (!workforce.ok || !attendance.ok) {
        throw new Error('Dependent service unavailable');
      }
      return {
        service: 'api-gateway',
        status: 'up',
        dependencies: {
          workforce: await workforce.json(),
          attendance: await attendance.json(),
        },
      };
    } catch {
      throw new ServiceUnavailableException(
        'A dependent service is unavailable',
      );
    }
  }
}
