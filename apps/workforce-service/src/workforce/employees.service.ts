import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Department } from '../database/entities/department.entity.js';
import { Employee } from '../database/entities/employee.entity.js';
import { AuthService, revokeEmployeeCredentials } from './auth.service.js';
import { unsetPassword } from './credentials.js';
import {
  employeeWriteError,
  ensureDepartment,
  insertEmployee,
  publicEmployee,
} from './employee-record.js';
import { employeeUpdate, newEmployee } from './input.js';

@Injectable()
export class EmployeesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async list(afterId: number, limit: number) {
    const employees = await this.db.manager
      .createQueryBuilder(Employee, 'employee')
      .where('employee.id > :afterId', { afterId })
      .orderBy('employee.id', 'ASC')
      .take(limit + 1)
      .getMany();
    const items = employees.slice(0, limit).map(publicEmployee);
    return {
      items,
      nextAfterId: employees.length > limit ? items.at(-1)?.id : null,
    };
  }

  async summaries(lookup: string | number[]) {
    return this.db.manager.find(Employee, {
      select: {
        id: true,
        employeeNumber: true,
        fullName: true,
        isActive: true,
      },
      where:
        typeof lookup === 'string'
          ? { employeeNumber: lookup }
          : { id: In(lookup) },
      take: 100,
    });
  }

  async departments() {
    return this.db.manager.find(Department, {
      select: { id: true, code: true, name: true },
      order: { code: 'ASC' },
    });
  }

  async get(id: number) {
    const employee = await this.db.manager.findOneBy(Employee, { id });
    if (!employee) throw new NotFoundException('Employee not found');
    return publicEmployee(employee);
  }

  private lockEmployee(manager: EntityManager, id: number) {
    return manager.findOne(Employee, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async verifyAdmin(manager: EntityManager, token: string) {
    if ((await this.auth.authenticate(token, manager)).role !== 'HR_ADMIN') {
      throw new ForbiddenException();
    }
  }

  async create(actor: Employee, token: string, body: unknown) {
    const input = newEmployee(body);
    if (input.role !== 'EMPLOYEE')
      throw new ForbiddenException(
        'Create an employee before granting HR access',
      );
    try {
      return await this.db.transaction(async (manager) => {
        await this.lockEmployee(manager, actor.id);
        await this.verifyAdmin(manager, token);
        return publicEmployee(await insertEmployee(manager, input));
      });
    } catch (error) {
      employeeWriteError(error);
    }
  }

  async update(actor: Employee, token: string, id: number, body: unknown) {
    const input = employeeUpdate(body);
    if (
      actor.id === id &&
      (input.isActive === false || input.role === 'EMPLOYEE')
    ) {
      throw new ForbiddenException(
        'You cannot deactivate or demote your own account',
      );
    }

    try {
      return await this.db.transaction(async (manager) => {
        // Serialize identity changes against HR actions and acquire shared locks in ID order.
        const first = await this.lockEmployee(manager, Math.min(actor.id, id));
        const second =
          actor.id === id
            ? first
            : await this.lockEmployee(manager, Math.max(actor.id, id));
        await this.verifyAdmin(manager, token);
        const employee = actor.id >= id ? first : second;
        if (!employee) throw new NotFoundException('Employee not found');
        if (input.departmentId !== undefined)
          await ensureDepartment(manager, input.departmentId);

        const emailChanged =
          input.email !== undefined && input.email !== employee.email;
        const credentialChange =
          emailChanged ||
          (input.role !== undefined && input.role !== employee.role) ||
          (input.isActive !== undefined &&
            input.isActive !== employee.isActive);
        await manager.update(
          Employee,
          id,
          emailChanged ? { ...input, passwordHash: unsetPassword } : input,
        );
        if (credentialChange) await revokeEmployeeCredentials(manager, id);
        return publicEmployee(await manager.findOneByOrFail(Employee, { id }));
      });
    } catch (error) {
      employeeWriteError(error);
    }
  }
}
