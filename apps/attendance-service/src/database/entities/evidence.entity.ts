import {
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { locationStatuses } from '../../attendance/location.js';
import { AttendanceSession } from './schedule.entity.js';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;
const serverTime = {
  type: 'datetime',
  precision: 6,
  default: () => 'CURRENT_TIMESTAMP(6)',
  insert: false,
  update: false,
} as const;
const eventTypes = ['CHECK_IN', 'CHECK_OUT'] as const;
type EventType = (typeof eventTypes)[number];

@Entity({ name: 'attendance_events', engine: 'InnoDB' })
@Index('uq_event_type', ['sessionId', 'eventType'], { unique: true })
export class AttendanceEvent {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @ForeignKey(() => AttendanceSession, {
    name: 'fk_event_session',
    ...restrict,
  })
  @Column({ name: 'session_id', type: 'int', unsigned: true, update: false })
  sessionId: number;

  @Column({ name: 'event_type', type: 'enum', enum: eventTypes, update: false })
  eventType: EventType;

  @Column({ name: 'submitted_at', ...serverTime })
  submittedAt: Date;

  @Column({
    name: 'location_status',
    type: 'enum',
    enum: locationStatuses,
    default: 'NOT_PROVIDED',
    update: false,
  })
  locationStatus: (typeof locationStatuses)[number];

  @Column({
    name: 'location_source',
    type: 'enum',
    enum: ['BROWSER', 'IP', 'NONE'],
    default: 'NONE',
    update: false,
  })
  locationSource: 'BROWSER' | 'IP' | 'NONE';

  @Column({
    type: 'decimal',
    precision: 9,
    scale: 6,
    nullable: true,
    update: false,
  })
  latitude: string | null;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 6,
    nullable: true,
    update: false,
  })
  longitude: string | null;

  @Column({
    name: 'accuracy_meters',
    type: 'decimal',
    precision: 12,
    scale: 3,
    nullable: true,
    update: false,
  })
  accuracyMeters: string | null;

  @Column({
    name: 'location_captured_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    update: false,
  })
  locationCapturedAt: Date | null;

  @Column({
    name: 'location_address',
    type: 'varchar',
    length: 500,
    nullable: true,
    update: false,
  })
  locationAddress: string | null;

  @Column({
    name: 'geocode_status',
    type: 'enum',
    enum: ['NOT_REQUESTED', 'RESOLVED', 'UNAVAILABLE'],
    default: 'NOT_REQUESTED',
    update: false,
  })
  geocodeStatus: 'NOT_REQUESTED' | 'RESOLVED' | 'UNAVAILABLE';

  @Column({
    name: 'geocode_provider',
    type: 'varchar',
    length: 128,
    nullable: true,
    update: false,
  })
  geocodeProvider: string | null;
}

@Entity({ name: 'photo_evidence', engine: 'InnoDB' })
@Index('uq_photo_object', ['objectKey'], { unique: true })
@Index('ix_photo_source', ['source', 'eventId'])
@Index('ix_photo_expiry', ['storageState', 'expiresAt'])
export class PhotoEvidence {
  @ForeignKey(() => AttendanceEvent, { name: 'fk_photo_event', ...restrict })
  @PrimaryColumn({
    name: 'event_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  eventId: number;

  @Column({ name: 'object_key', type: 'varbinary', length: 16, update: false })
  objectKey: Buffer;

  @Column({ type: 'enum', enum: ['CAMERA', 'MANUAL'], update: false })
  source: 'CAMERA' | 'MANUAL';

  @Column({
    name: 'media_type',
    type: 'enum',
    enum: ['image/jpeg', 'image/png'],
    update: false,
  })
  mediaType: 'image/jpeg' | 'image/png';

  @Column({ name: 'byte_size', type: 'int', unsigned: true, update: false })
  byteSize: number;

  @Column({ name: 'width_px', type: 'int', unsigned: true, update: false })
  widthPx: number;

  @Column({ name: 'height_px', type: 'int', unsigned: true, update: false })
  heightPx: number;

  @Column({
    name: 'validation_state',
    type: 'enum',
    enum: ['PENDING', 'PASSED', 'FAILED'],
    default: 'PENDING',
  })
  validationState: 'PENDING' | 'PASSED' | 'FAILED';

  @Column({
    name: 'storage_state',
    type: 'enum',
    enum: ['STAGED', 'STORED', 'PURGED'],
    default: 'STAGED',
  })
  storageState: 'STAGED' | 'STORED' | 'PURGED';

  @Column({ name: 'expires_at', type: 'datetime', precision: 6, update: false })
  expiresAt: Date;

  @Column({
    name: 'envelope_version',
    type: 'smallint',
    unsigned: true,
    nullable: true,
  })
  envelopeVersion: number | null;

  @Column({ name: 'key_id', type: 'varchar', length: 128, nullable: true })
  keyId: string | null;
}

@Entity({ name: 'evidence_reviews', engine: 'InnoDB' })
export class EvidenceReview {
  @ForeignKey(() => PhotoEvidence, { name: 'fk_review_photo', ...restrict })
  @PrimaryColumn({
    name: 'event_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  eventId: number;

  @Column({
    name: 'reviewer_employee_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  reviewerEmployeeId: number;

  @Column({ type: 'enum', enum: ['APPROVED', 'REJECTED'], update: false })
  decision: 'APPROVED' | 'REJECTED';

  @Column({ name: 'decided_at', ...serverTime })
  decidedAt: Date;

  @Column({ type: 'varchar', length: 500, update: false })
  reason: string;
}

@Entity({ name: 'attendance_receipts', engine: 'InnoDB' })
@Index('ix_receipt_result', ['resultEventId'])
@Index('ix_receipt_expiry', ['expiresAt'])
export class AttendanceReceipt {
  @PrimaryColumn({ name: 'actor_employee_id', type: 'int', unsigned: true })
  actorEmployeeId: number;

  @PrimaryColumn({ type: 'enum', enum: [...eventTypes, 'REVIEW'] })
  operation: EventType | 'REVIEW';

  @PrimaryColumn({ name: 'request_key', type: 'varbinary', length: 128 })
  requestKey: Buffer;

  @Column({
    name: 'payload_fingerprint',
    type: 'varbinary',
    length: 32,
    update: false,
  })
  payloadFingerprint: Buffer;

  @ForeignKey(() => AttendanceEvent, { name: 'fk_receipt_event', ...restrict })
  @Column({
    name: 'result_event_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  resultEventId: number;

  @Column({ name: 'expires_at', type: 'datetime', precision: 6, update: false })
  expiresAt: Date;
}

@Entity({ name: 'evidence_audit', engine: 'InnoDB' })
@Index('ix_audit_photo_time', ['eventId', 'recordedAt'])
export class EvidenceAudit {
  @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
  id: number;

  @ForeignKey(() => PhotoEvidence, { name: 'fk_audit_photo', ...restrict })
  @Column({ name: 'event_id', type: 'int', unsigned: true, update: false })
  eventId: number;

  @Column({
    name: 'actor_employee_id',
    type: 'int',
    unsigned: true,
    update: false,
  })
  actorEmployeeId: number;

  @Column({
    type: 'enum',
    enum: ['REVIEW_DECIDED', 'PHOTO_ACCESSED'],
    update: false,
  })
  action: 'REVIEW_DECIDED' | 'PHOTO_ACCESSED';

  @Column({ name: 'recorded_at', ...serverTime })
  recordedAt: Date;
}
