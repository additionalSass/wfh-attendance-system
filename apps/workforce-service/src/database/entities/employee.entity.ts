import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Department } from './department.entity.js';

export const employeeRoles = ['EMPLOYEE', 'HR_ADMIN'] as const;
export const workTimezones = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
] as const;
export type EmployeeRole = (typeof employeeRoles)[number];
export type WorkTimezone = (typeof workTimezones)[number];

@Entity({ name: 'employees', engine: 'InnoDB' })
@Index('uq_employees_employee_number', ['employeeNumber'], { unique: true })
@Index('uq_employees_email', ['email'], { unique: true })
@Index('ix_employees_department_id', ['departmentId'])
export class Employee {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @Column({
    name: 'employee_number',
    type: 'varchar',
    length: 32,
    collation: 'utf8mb4_0900_as_ci',
  })
  employeeNumber: string;

  @Column({ name: 'full_name', type: 'varchar', length: 150 })
  fullName: string;

  @Column({ type: 'varchar', length: 254, collation: 'utf8mb4_0900_as_ci' })
  email: string;

  @Column({
    name: 'password_hash',
    type: 'varchar',
    length: 255,
    select: false,
  })
  passwordHash: string;

  @Column({ name: 'department_id', type: 'int', unsigned: true })
  departmentId: number;

  @ManyToOne(() => Department, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'department_id',
    foreignKeyConstraintName: 'fk_employees_department',
  })
  department: Relation<Department>;

  @Column({ type: 'enum', enum: employeeRoles, default: 'EMPLOYEE' })
  role: EmployeeRole;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'work_timezone', type: 'enum', enum: workTimezones })
  workTimezone: WorkTimezone;

  @CreateDateColumn({
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt: Date;

  @Column({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt: Date;
}
