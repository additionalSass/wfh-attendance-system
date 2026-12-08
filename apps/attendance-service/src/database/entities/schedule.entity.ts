import {
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

const timezones = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
type WorkTimezone = (typeof timezones)[number];

@Entity({ name: 'shift_policy_versions', engine: 'InnoDB' })
@Index('uq_policy_version', ['code', 'version'], { unique: true })
export class ShiftPolicyVersion {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @Column({ type: 'varchar', length: 32, update: false })
  code: string;

  @Column({ type: 'smallint', unsigned: true, update: false })
  version: number;

  @Column({ name: 'local_start', type: 'time', update: false })
  localStart: string;

  @Column({ name: 'local_end', type: 'time', update: false })
  localEnd: string;

  @Column({
    name: 'end_day_offset',
    type: 'tinyint',
    unsigned: true,
    update: false,
  })
  endDayOffset: number;

  @Column({
    name: 'grace_minutes',
    type: 'smallint',
    unsigned: true,
    update: false,
  })
  graceMinutes: number;
}

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;

@Entity({ name: 'shift_assignments', engine: 'InnoDB' })
@Index('uq_assignment_start', ['employeeId', 'effectiveFrom'], { unique: true })
@Index('uq_assignment_context', ['id', 'employeeId', 'policyVersionId'], {
  unique: true,
})
@Index('ix_assignment_policy', ['policyVersionId'])
export class ShiftAssignment {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @Column({ name: 'employee_id', type: 'int', unsigned: true, update: false })
  employeeId: number;

  @ForeignKey(() => ShiftPolicyVersion, {
    name: 'fk_assignment_policy',
    ...restrict,
  })
  @Column({
    name: 'policy_version_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  policyVersionId: number;

  @Column({
    name: 'work_timezone',
    type: 'enum',
    enum: timezones,
    update: false,
  })
  workTimezone: WorkTimezone;

  @Column({ name: 'effective_from', type: 'date', update: false })
  effectiveFrom: string;

  @Column({ name: 'effective_until', type: 'date', nullable: true })
  effectiveUntil: string | null;
}

@Entity({ name: 'shift_assignment_timezones', engine: 'InnoDB' })
@Index('uq_assignment_timezone_start', ['assignmentId', 'effectiveFrom'], {
  unique: true,
})
export class ShiftAssignmentTimezone {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @ForeignKey(() => ShiftAssignment, {
    name: 'fk_assignment_timezone',
    ...restrict,
  })
  @Column({ name: 'assignment_id', type: 'int', unsigned: true, update: false })
  assignmentId: number;

  @Column({
    name: 'work_timezone',
    type: 'enum',
    enum: timezones,
    update: false,
  })
  workTimezone: WorkTimezone;

  @Column({ name: 'effective_from', type: 'date', update: false })
  effectiveFrom: string;

  @Column({ name: 'effective_until', type: 'date', nullable: true })
  effectiveUntil: string | null;
}

@Entity({ name: 'attendance_sessions', engine: 'InnoDB' })
@Index('uq_session_work_date', ['employeeId', 'workDate'], { unique: true })
@Index('ix_session_work_date', ['workDate'])
@Index('ix_session_department_date', ['departmentId', 'workDate'])
@Index('ix_session_assignment', [
  'assignmentId',
  'employeeId',
  'policyVersionId',
])
@ForeignKey(
  () => ShiftAssignment,
  ['assignmentId', 'employeeId', 'policyVersionId'],
  ['id', 'employeeId', 'policyVersionId'],
  { name: 'fk_session_assignment', ...restrict },
)
export class AttendanceSession {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @Column({ name: 'assignment_id', type: 'int', unsigned: true, update: false })
  assignmentId: number;

  @Column({ name: 'employee_id', type: 'int', unsigned: true, update: false })
  employeeId: number;

  @Column({
    name: 'policy_version_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  policyVersionId: number;

  @Column({ name: 'work_date', type: 'date', update: false })
  workDate: string;

  @Column({ name: 'department_id', type: 'int', unsigned: true, update: false })
  departmentId: number;

  @Column({
    name: 'work_timezone',
    type: 'enum',
    enum: timezones,
    update: false,
  })
  workTimezone: WorkTimezone;

  @Column({
    name: 'grace_minutes',
    type: 'smallint',
    unsigned: true,
    update: false,
  })
  graceMinutes: number;

  @Column({
    name: 'planned_start_utc',
    type: 'datetime',
    precision: 6,
    update: false,
  })
  plannedStartUtc: Date;

  @Column({
    name: 'planned_end_utc',
    type: 'datetime',
    precision: 6,
    update: false,
  })
  plannedEndUtc: Date;
}
