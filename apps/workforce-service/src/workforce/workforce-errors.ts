import { Catch, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class WorkforceErrors implements ExceptionFilter {
  private readonly logger = new Logger(WorkforceErrors.name);

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException && error.getStatus() < 500) {
      const status = error.getStatus();
      const message =
        error.cause instanceof SyntaxError || error.cause instanceof URIError
          ? 'Invalid request'
          : status === 404
            ? 'Resource not found'
            : error.message;
      response.status(status).json({ statusCode: status, message });
      return;
    }
    if (!(error instanceof HttpException))
      this.logger.error('Workforce request failed');
    const status = error instanceof HttpException ? error.getStatus() : 500;
    response
      .status(status)
      .json({ statusCode: status, message: 'Workforce request unavailable' });
  }
}
