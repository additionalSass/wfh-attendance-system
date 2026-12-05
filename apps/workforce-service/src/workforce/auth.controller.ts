import { isIP } from 'node:net';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthLimits } from './auth-limits.js';
import { AuthService } from './auth.service.js';
import { publicEmployee } from './employee-record.js';
import { emailAddress, fields, passwordInput } from './input.js';
import { InternalGuard, sessionToken } from './internal-access.js';

function source(request: Request) {
  const ip = request.get('x-workforce-client-ip') ?? '';
  return isIP(ip) ? ip : 'unknown';
}

@Controller('internal/auth')
@UseGuards(InternalGuard)
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AuthLimits) private readonly limits: AuthLimits,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  login(@Req() request: Request, @Body() value: unknown) {
    const body = fields(value, ['email', 'password']);
    const email = emailAddress(body.email);
    const password = passwordInput(body.password, 1);
    this.limits.check('login', source(request), email);
    return this.auth.login(email, password);
  }

  @Get('me')
  async me(@Req() request: Request) {
    return publicEmployee(await this.auth.authenticate(sessionToken(request)));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request) {
    await this.auth.logout(sessionToken(request));
  }

  @Post('password-reset/request')
  @HttpCode(202)
  requestReset(@Req() request: Request, @Body() value: unknown) {
    const body = fields(value, ['email']);
    const email = emailAddress(body.email);
    this.limits.check('request', source(request), email);
    this.auth.requestReset(email);
  }

  @Post('password-reset/confirm')
  @HttpCode(204)
  async confirmReset(@Req() request: Request, @Body() value: unknown) {
    const body = fields(value, ['token', 'password']);
    const password = passwordInput(body.password, 15);
    this.limits.check('reset', source(request));
    await this.auth.resetPassword(
      typeof body.token === 'string' ? body.token : '',
      password,
    );
  }
}
