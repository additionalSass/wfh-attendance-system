import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { EmployeesService } from './employees.service.js';
import { fields, positiveId } from './input.js';
import {
  HrAdminGuard,
  InternalGuard,
  sessionToken,
} from './internal-access.js';
import type { AdminRequest } from './internal-access.js';

@Controller('internal')
@UseGuards(InternalGuard, HrAdminGuard)
export class EmployeesController {
  constructor(
    @Inject(EmployeesService) private readonly employees: EmployeesService,
  ) {}

  @Get('departments')
  departments() {
    return this.employees.departments();
  }

  @Get('employees')
  list(@Query() query: unknown) {
    const { afterId, limit } = fields(query, ['afterId', 'limit']);
    return this.employees.list(
      afterId === undefined ? 0 : positiveId(afterId, 'afterId'),
      limit === undefined ? 50 : positiveId(limit, 'limit', 100),
    );
  }

  @Get('employees/:id')
  get(@Param('id') id: string) {
    return this.employees.get(positiveId(id));
  }

  @Post('employees')
  create(@Req() request: AdminRequest, @Body() body: unknown) {
    return this.employees.create(request.employee, sessionToken(request), body);
  }

  @Patch('employees/:id')
  update(
    @Req() request: AdminRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.employees.update(
      request.employee,
      sessionToken(request),
      positiveId(id),
      body,
    );
  }

  @Delete('employees/:id')
  @HttpCode(204)
  async deactivate(@Req() request: AdminRequest, @Param('id') id: string) {
    await this.employees.update(
      request.employee,
      sessionToken(request),
      positiveId(id),
      { isActive: false },
    );
  }
}
