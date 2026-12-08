import { locationInput } from './location.js';
import type { Actor } from './input.js';
import type { QueryRunner } from 'typeorm';
import { createHash } from 'node:crypto';
import {
  AttendanceError,
  choice,
  day,
  fields,
  integer,
  invalid,
  zones,
} from './input.js';

export type Source = 'CAMERA' | 'MANUAL';
export interface StoredPhotoRecord {
  object_key: Buffer;
  source: Source;
  media_type: string;
  byte_size: number;
  width_px: number;
  height_px: number;
  key_id: string;
  envelope_version: number;
}
export type Operation = 'CHECK_IN' | 'CHECK_OUT' | 'REVIEW';
export interface PreparedPhoto {
  source: Source;
  digest: Buffer;
  objectKey: Buffer;
  mediaType: 'image/jpeg' | 'image/png';
  byteSize: number;
  width: number;
  height: number;
  validationState: 'PASSED';
  storageState: 'STORED';
  envelopeVersion: number;
  keyId: string;
}
// Only a server implementation can construct this result. The DB assigns expiry after the punch.
export abstract class EvidencePreparation {
  abstract prepare(
    bytes: Buffer,
    source: Source,
    coordination?: QueryRunner,
  ): Promise<PreparedPhoto>;
  async settle(_photo: PreparedPhoto): Promise<void> {}
  async assertAvailable(_photo: StoredPhotoRecord): Promise<void> {}
  async retrieve(_actor: Actor, _id: number): Promise<Buffer> {
    throw new AttendanceError(
      503,
      'EVIDENCE_UNAVAILABLE',
      'Photo retrieval unavailable',
    );
  }
}
export class UnavailableEvidence extends EvidencePreparation {
  async prepare(): Promise<never> {
    throw new AttendanceError(
      503,
      'EVIDENCE_UNAVAILABLE',
      'Photo preparation is unavailable',
    );
  }
}
export function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest();
}
export function fingerprint(
  operation: Operation,
  semanticFields: readonly (number | string | null)[],
) {
  return sha256(JSON.stringify([1, operation, ...semanticFields]));
}
export function requestKey(value: unknown) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,128}$/u.test(value))
    invalid('Idempotency-Key');
  return Buffer.from(value, 'ascii');
}
export function punchInput(
  operation: 'CHECK_IN' | 'CHECK_OUT',
  value: unknown,
  bytes: unknown,
  locationHeader?: unknown,
) {
  const q = fields(
    value,
    operation === 'CHECK_IN'
      ? ['source', 'workDate', 'expectedWorkTimezone']
      : ['source', 'sessionId'],
  );
  const source = choice(q.source, 'source', ['CAMERA', 'MANUAL'] as const);
  if (
    !Buffer.isBuffer(bytes) ||
    !bytes.length ||
    bytes.length > 5 * 1024 * 1024
  )
    invalid('photo bytes');
  const workDate = q.workDate === undefined ? undefined : day(q.workDate);
  const expectedWorkTimezone =
    q.expectedWorkTimezone === undefined
      ? undefined
      : choice(q.expectedWorkTimezone, 'expectedWorkTimezone', zones);
  const sessionId =
    operation === 'CHECK_OUT' ? integer(q.sessionId, 'sessionId') : undefined;
  const digest = sha256(bytes);
  const location = locationInput(locationHeader);
  return {
    source,
    location,
    bytes,
    digest,
    workDate,
    expectedWorkTimezone,
    sessionId,
    hash: fingerprint(operation, [
      workDate ?? sessionId ?? null,
      source,
      digest.toString('hex'),
      // Preserve existing receipts when the old client omitted location.
      ...(location.status === 'NOT_PROVIDED' ? [] : [JSON.stringify(location)]),
      ...(expectedWorkTimezone ? [expectedWorkTimezone] : []),
    ]),
  };
}
export function verifyPrepared(
  p: PreparedPhoto,
  input: ReturnType<typeof punchInput>,
) {
  if (
    p.source !== input.source ||
    !Buffer.isBuffer(p.digest) ||
    !p.digest.equals(input.digest) ||
    !Buffer.isBuffer(p.objectKey) ||
    p.objectKey.length !== 16 ||
    p.validationState !== 'PASSED' ||
    p.storageState !== 'STORED' ||
    !['image/jpeg', 'image/png'].includes(p.mediaType) ||
    p.byteSize !== input.bytes.length ||
    ![p.width, p.height].every(
      (v) => Number.isInteger(v) && v > 0 && v <= 4294967295,
    ) ||
    !Number.isInteger(p.envelopeVersion) ||
    p.envelopeVersion < 1 ||
    p.envelopeVersion > 65535 ||
    typeof p.keyId !== 'string' ||
    !p.keyId.trim() ||
    p.keyId.length > 128
  )
    throw new AttendanceError(
      503,
      'EVIDENCE_UNAVAILABLE',
      'Photo preparation could not be verified',
    );
}
