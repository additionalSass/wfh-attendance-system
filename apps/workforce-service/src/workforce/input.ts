import { BadRequestException } from '@nestjs/common';
import {
  employeeRoles,
  workTimezones,
} from '../database/entities/employee.entity.js';
import type { Employee } from '../database/entities/employee.entity.js';

export function fields(value: unknown, allowed: readonly string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((field) => !allowed.includes(field))
  ) {
    throw new BadRequestException('Invalid request fields');
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, max: number) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    Array.from(value).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  ) {
    throw new BadRequestException(`Invalid ${field}`);
  }
  return value.trim();
}

export function emailAddress(value: unknown) {
  const email = requiredText(value, 'email', 254).toLowerCase();
  const [local] = email.split('@');
  if (
    local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(
      email,
    )
  ) {
    throw new BadRequestException('Invalid email');
  }
  return email;
}

export function positiveId(value: unknown, field = 'id', max = 4_294_967_295) {
  const id =
    typeof value === 'string' && /^[1-9]\d{0,9}$/u.test(value)
      ? Number(value)
      : value;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > max) {
    throw new BadRequestException(`Invalid ${field}`);
  }
  return id;
}

export function passwordInput(value: unknown, minimum: number) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 128 ||
    Array.from(value).length < minimum
  ) {
    throw new BadRequestException('Invalid password length');
  }
  return value;
}

type EmployeeFields = Pick<
  Employee,
  | 'employeeNumber'
  | 'fullName'
  | 'email'
  | 'departmentId'
  | 'workTimezone'
  | 'role'
  | 'isActive'
>;

function boolean(value: unknown) {
  if (typeof value !== 'boolean')
    throw new BadRequestException('Invalid isActive');
  return value;
}

function choice<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
) {
  const selected = allowed.find((option) => option === value);
  if (!selected) throw new BadRequestException(`Invalid ${field}`);
  return selected;
}

function employeeNumber(value: unknown) {
  const number = requiredText(value, 'employeeNumber', 32);
  if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(number)) {
    throw new BadRequestException('Invalid employeeNumber');
  }
  return number;
}

const validators = {
  employeeNumber,
  fullName: (value) => requiredText(value, 'fullName', 150),
  email: emailAddress,
  departmentId: (value) => {
    if (typeof value !== 'number')
      throw new BadRequestException('Invalid departmentId');
    return positiveId(value, 'departmentId');
  },
  workTimezone: (value) => choice(value, workTimezones, 'workTimezone'),
  role: (value) => choice(value, employeeRoles, 'role'),
  isActive: boolean,
} satisfies {
  [K in keyof EmployeeFields]: (value: unknown) => EmployeeFields[K];
};

export function employeeUpdate(value: unknown): Partial<EmployeeFields> {
  const body = fields(value, Object.keys(validators));
  const keys = Object.keys(body) as (keyof EmployeeFields)[];
  if (!keys.length)
    throw new BadRequestException('Supply at least one employee field');
  return Object.fromEntries(
    keys.map((key) => [key, validators[key](body[key])]),
  );
}

export function newEmployee(value: unknown): EmployeeFields {
  const body = fields(value, Object.keys(validators));
  return {
    employeeNumber: validators.employeeNumber(body.employeeNumber),
    fullName: validators.fullName(body.fullName),
    email: validators.email(body.email),
    departmentId: validators.departmentId(body.departmentId),
    workTimezone: validators.workTimezone(body.workTimezone),
    role: validators.role(body.role === undefined ? 'EMPLOYEE' : body.role),
    isActive: validators.isActive(
      body.isActive === undefined ? true : body.isActive,
    ),
  };
}
