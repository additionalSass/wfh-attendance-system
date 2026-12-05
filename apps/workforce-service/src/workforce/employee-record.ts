import { BadRequestException, ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Department } from '../database/entities/department.entity.js';
import { Employee } from '../database/entities/employee.entity.js';
import { unsetPassword } from './credentials.js';
import type { newEmployee } from './input.js';

export function publicEmployee(employee: Employee) {
  const {
    id,
    employeeNumber,
    fullName,
    email,
    departmentId,
    role,
    isActive,
    workTimezone,
    createdAt,
    updatedAt,
  } = employee;
  return {
    id,
    employeeNumber,
    fullName,
    email,
    departmentId,
    role,
    isActive,
    workTimezone,
    createdAt,
    updatedAt,
  };
}

export async function ensureDepartment(
  manager: EntityManager,
  departmentId: number,
) {
  if (!(await manager.existsBy(Department, { id: departmentId }))) {
    throw new BadRequestException('Unknown departmentId');
  }
}

export function employeeWriteError(error: unknown): never {
  if (error instanceof QueryFailedError) {
    const { code } = error.driverError as { code?: string };
    if (code === 'ER_DUP_ENTRY') {
      throw new ConflictException('Employee number or email already exists');
    }
    if (code === 'ER_NO_REFERENCED_ROW_2') {
      throw new BadRequestException('Unknown departmentId');
    }
  }
  throw error;
}

export async function insertEmployee(
  manager: EntityManager,
  input: ReturnType<typeof newEmployee>,
) {
  await ensureDepartment(manager, input.departmentId);
  const { identifiers } = await manager.insert(Employee, {
    ...input,
    passwordHash: unsetPassword,
  });
  return manager.findOneByOrFail(Employee, { id: Number(identifiers[0].id) });
}
