import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Employee } from './employee.entity.js';

@Entity({ name: 'password_resets', engine: 'InnoDB' })
@Index('uq_password_resets_token_hash', ['tokenHash'], { unique: true })
export class PasswordReset {
  @PrimaryColumn({ name: 'employee_id', type: 'int', unsigned: true })
  employeeId: number;

  @ManyToOne(() => Employee, {
    nullable: false,
    onDelete: 'CASCADE',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'employee_id',
    foreignKeyConstraintName: 'fk_password_resets_employee',
  })
  employee: Relation<Employee>;

  @Column({ name: 'token_hash', type: 'binary', length: 32, select: false })
  tokenHash: Buffer;

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date;
}
