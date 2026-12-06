import { HttpException } from '@nestjs/common';

export class AttendanceError extends HttpException {
  constructor(status: number, code: string, message: string) {
    super({ statusCode: status, code, message }, status);
  }
}
export function invalid(field: string): never {
  throw new AttendanceError(400, 'INVALID_INPUT', `Invalid ${field}`);
}
export function conflict(code: string, message: string): never {
  throw new AttendanceError(409, code, message);
}
export function missing(): never {
  throw new AttendanceError(404, 'NOT_FOUND', 'Resource not found');
}
export function fields(value: unknown, allowed: readonly string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    invalid('request fields');
  return value as Record<string, unknown>;
}
export function integer(
  value: unknown,
  name: string,
  min = 1,
  max = 4294967295,
) {
  const n =
    typeof value === 'string' && /^(0|[1-9]\d{0,9})$/u.test(value)
      ? Number(value)
      : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max)
    invalid(name);
  return n;
}
export function choice<T extends string>(
  value: unknown,
  name: string,
  choices: readonly T[],
): T {
  return choices.find((item) => item === value) ?? invalid(name);
}
export function day(value: unknown, name = 'workDate') {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value))
    invalid(name);
  try {
    Temporal.PlainDate.from(value);
  } catch {
    invalid(name);
  }
  return value;
}
export const zones = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
] as const;
export type Zone = (typeof zones)[number];
export interface Actor {
  id: number;
  departmentId: number;
  workTimezone: Zone;
  role: 'HR_ADMIN' | 'EMPLOYEE';
  isActive: true;
}
export function requireHr(actor: Actor) {
  if (!actor.isActive || actor.role !== 'HR_ADMIN')
    throw new AttendanceError(
      403,
      'HR_REQUIRED',
      'HR administrator access required',
    );
}
export function pageInput(q: Record<string, unknown>) {
  return {
    afterId: integer(q.afterId ?? 0, 'afterId', 0),
    limit: integer(q.limit ?? 50, 'limit', 1, 100),
  };
}
export function page<T extends { id: number }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextAfterId: rows.length > limit ? items.at(-1)!.id : null };
}
