import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

@Catch(HttpException)
export class RequestErrors implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error.getStatus();
    const message =
      error.cause instanceof SyntaxError || error.cause instanceof URIError
        ? 'Invalid request'
        : status === 404
          ? 'Resource not found'
          : error.message;
    response.set('Cache-Control', 'no-store');
    const detail = error.getResponse();
    const code =
      typeof detail === 'object' && 'code' in detail ? detail.code : undefined;
    const attendance = /^\/api\/(hr\/)?attendance(?:\/|$)/u.test(
      host.switchToHttp().getRequest().url,
    );
    response.status(status).json({
      statusCode: status,
      message,
      code: code ?? (attendance ? 'REQUEST_REJECTED' : undefined),
    });
  }
}
