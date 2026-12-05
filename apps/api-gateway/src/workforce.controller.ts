import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BrowserRequestGuard, browserSession } from './browser-session.js';
import { WorkforceClient } from './workforce-client.js';

function employeePath(id: string) {
  if (!/^[1-9]\d{0,9}$/u.test(id)) throw new BadRequestException('Invalid id');
  return `employees/${id}`;
}

@Controller('api')
@UseGuards(BrowserRequestGuard)
export class WorkforceController {
  constructor(
    @Inject(WorkforceClient) private readonly workforce: WorkforceClient,
  ) {}

  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const result = await this.workforce.request(request, 'auth/login', body);
    if (
      !result ||
      typeof result !== 'object' ||
      !('token' in result) ||
      typeof result.token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(result.token) ||
      !('expiresAt' in result) ||
      typeof result.expiresAt !== 'string' ||
      !('employee' in result)
    ) {
      throw new BadGatewayException('Invalid Workforce login response');
    }

    const maxAge = Date.parse(result.expiresAt) - Date.now();
    if (!Number.isFinite(maxAge) || maxAge <= 0) {
      throw new BadGatewayException('Invalid Workforce session expiry');
    }
    const { cookieName, options } = browserSession();
    response.cookie(cookieName, result.token, { ...options, maxAge });
    return result.employee;
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.workforce.request(request, 'auth/logout');
    const { cookieName, options } = browserSession();
    response.clearCookie(cookieName, options);
  }

  @Get('auth/me')
  me(@Req() request: Request) {
    return this.workforce.request(request, 'auth/me');
  }

  @Post('auth/password-reset/request')
  @HttpCode(202)
  async requestReset(@Req() request: Request, @Body() body: unknown) {
    await this.workforce.request(request, 'auth/password-reset/request', body);
  }

  @Post('auth/password-reset/confirm')
  @HttpCode(204)
  async confirmReset(@Req() request: Request, @Body() body: unknown) {
    await this.workforce.request(request, 'auth/password-reset/confirm', body);
  }

  @Get('departments')
  departments(@Req() request: Request) {
    return this.workforce.request(request, 'departments');
  }

  @Get('employees')
  list(@Req() request: Request) {
    const queryStart = request.originalUrl.indexOf('?');
    const query =
      queryStart === -1 ? '' : request.originalUrl.slice(queryStart);
    return this.workforce.request(request, `employees${query}`);
  }

  @Get('employees/:id')
  get(@Req() request: Request, @Param('id') id: string) {
    return this.workforce.request(request, employeePath(id));
  }

  @Post('employees')
  create(@Req() request: Request, @Body() body: unknown) {
    return this.workforce.request(request, 'employees', body);
  }

  @Patch('employees/:id')
  update(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.workforce.request(request, employeePath(id), body);
  }

  @Delete('employees/:id')
  @HttpCode(204)
  async deactivate(@Req() request: Request, @Param('id') id: string) {
    await this.workforce.request(request, employeePath(id));
  }
}
