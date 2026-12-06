import {
  Injectable,
  Inject,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import type { DataSource, QueryRunner } from 'typeorm';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import {
  EvidencePreparation,
  sha256,
  type PreparedPhoto,
  type Source,
  type StoredPhotoRecord,
} from '../attendance/evidence.js';
import {
  AttendanceError,
  missing,
  requireHr,
  type Actor,
} from '../attendance/input.js';
import { EvidenceCrypto } from './crypto.js';
import { PrivateStorage } from './storage.js';
import { ImageWorkers } from './workers.js';
import { imageDefaults } from './image.js';
import { transaction } from '../attendance/transaction.js';
export const objectLock = (id: string) => 'attendance:object:' + id;
@Injectable()
export class PhotoEvidenceService
  extends EvidencePreparation
  implements OnModuleInit, OnModuleDestroy
{
  private readonly log = new Logger(PhotoEvidenceService.name);
  private crypto!: EvidenceCrypto;
  private storage!: PrivateStorage;
  private workers!: ImageWorkers;
  private leases = new Map<string, QueryRunner>();
  private owned = new Set<string>();
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {
    super();
  }
  async onModuleInit() {
    this.crypto = await EvidenceCrypto.load(
      this.config.getOrThrow('EVIDENCE_KEY_MANIFEST'),
      this.config.getOrThrow('EVIDENCE_ACTIVE_KEY_ID'),
    );
    this.storage = new PrivateStorage(
      this.config.getOrThrow('EVIDENCE_STORAGE_DIR'),
    );
    await this.storage.initialize();
    const number = (
      name: string,
      fallback: number,
      min: number,
      max: number,
    ) => {
      const n = Number(this.config.get(name) ?? fallback);
      if (
        !Number.isFinite(n) ||
        n < min ||
        n > max ||
        (name !== 'EVIDENCE_FACE_THRESHOLD' && !Number.isInteger(n))
      )
        throw new Error('Invalid evidence resource configuration: ' + name);
      return n;
    };
    this.workers = new ImageWorkers(
      this.config.get('EVIDENCE_MODEL_FILE') ??
        resolve('models/ultraface-rfb-320.onnx'),
      number('EVIDENCE_WORKERS', 2, 1, 2),
      {
        maxDimension: number(
          'EVIDENCE_MAX_DIMENSION',
          imageDefaults.maxDimension,
          320,
          8192,
        ),
        maxPixels: number(
          'EVIDENCE_MAX_PIXELS',
          imageDefaults.maxPixels,
          76800,
          20000000,
        ),
        maxOutput: number(
          'EVIDENCE_MAX_OUTPUT_BYTES',
          imageDefaults.maxOutput,
          1024,
          5242880,
        ),
        threshold: number(
          'EVIDENCE_FACE_THRESHOLD',
          imageDefaults.threshold,
          0.5,
          1,
        ),
        timeoutMs: number(
          'EVIDENCE_PROCESS_TIMEOUT_MS',
          imageDefaults.timeoutMs,
          1000,
          8000,
        ),
      },
    );
    try {
      await this.workers.initialize();
    } catch (e) {
      this.workers.close();
      throw e;
    }
  }
  async onModuleDestroy() {
    this.workers?.close();
    for (const [id, lease] of this.leases) await this.release(id, lease);
  }
  async prepare(
    bytes: Buffer,
    source: Source,
    coordination?: QueryRunner,
  ): Promise<PreparedPhoto> {
    const start = performance.now();
    const image = await this.workers.process(bytes);
    const id = randomBytes(16).toString('hex'),
      lease = coordination ?? this.db.createQueryRunner();
    if (!coordination) this.owned.add(id);
    try {
      const [lock] = await lease.query('SELECT GET_LOCK(?,0) acquired', [
        objectLock(id),
      ]);
      if (Number(lock.acquired) !== 1)
        throw new Error('Object lease unavailable');
      this.leases.set(id, lease);
      const digest = sha256(bytes),
        encryptionStart = performance.now();
      const encrypted = this.crypto.encrypt(
        id,
        {
          source,
          digest: digest.toString('hex'),
          mediaType: image.mediaType,
          byteSize: bytes.length,
          width: image.inputWidth,
          height: image.inputHeight,
        },
        image,
      );
      const encryptedMs = performance.now() - encryptionStart,
        storageStart = performance.now();
      await this.storage.put(id, encrypted);
      this.log.log(
        JSON.stringify({
          action: 'photo_prepared',
          decodeMs: image.decodedMs,
          inferenceMs: image.inferenceMs,
          encryptedMs,
          storageMs: performance.now() - storageStart,
          totalMs: performance.now() - start,
          storedBytes: encrypted.length,
        }),
      );
      return {
        source,
        digest,
        objectKey: Buffer.from(id, 'hex'),
        mediaType: image.mediaType,
        byteSize: bytes.length,
        width: image.inputWidth,
        height: image.inputHeight,
        validationState: 'PASSED',
        storageState: 'STORED',
        envelopeVersion: 1,
        keyId: this.crypto.active,
      };
    } catch {
      await this.release(id, lease);
      throw new AttendanceError(
        503,
        'EVIDENCE_UNAVAILABLE',
        'Private evidence persistence failed',
      );
    } finally {
      image.bytes.fill(0);
    }
  }
  override async settle(photo: PreparedPhoto) {
    const id = photo.objectKey.toString('hex'),
      lease = this.leases.get(id);
    if (!lease) return;
    try {
      const rows = await lease.query(
        'SELECT event_id FROM photo_evidence WHERE object_key=?',
        [photo.objectKey],
      );
      if (!rows.length) await this.storage.delete(id);
    } catch {
      this.log.warn(
        'Evidence outcome unresolved; encrypted object left for reconciliation',
      );
    } finally {
      await this.release(id, lease);
    }
  }
  private async release(id: string, lease: QueryRunner) {
    this.leases.delete(id);
    try {
      await lease.query('SELECT RELEASE_LOCK(?)', [objectLock(id)]);
    } catch {
      const c = await lease.connect();
      c.destroy();
    } finally {
      if (this.owned.delete(id)) await lease.release();
    }
  }
  override async assertAvailable(p: StoredPhotoRecord) {
    try {
      const plaintext = this.crypto.decrypt(
        p.object_key.toString('hex'),
        await this.storage.read(p.object_key.toString('hex')),
        {
          source: p.source,
          mediaType: p.media_type,
          byteSize: p.byte_size,
          width: p.width_px,
          height: p.height_px,
          keyId: p.key_id,
          envelopeVersion: p.envelope_version,
        },
      );
      plaintext.fill(0);
    } catch {
      throw new AttendanceError(
        503,
        'EVIDENCE_UNREADABLE',
        'Photo cannot be verified for review',
      );
    }
  }
  async retrieve(actor: Actor, id: number) {
    requireHr(actor);
    let released: Buffer | undefined;
    try {
      return await transaction(this.db, undefined, async (tx) => {
        const [p] = await tx.query(
          'SELECT *,expires_at>UTC_TIMESTAMP(6) unexpired FROM photo_evidence WHERE event_id=? FOR UPDATE',
          [id],
        );
        if (!p) missing();
        if (p.storage_state === 'PURGED' || !Number(p.unexpired))
          throw new AttendanceError(
            410,
            'EVIDENCE_EXPIRED',
            'Photo retention has ended',
          );
        if (p.storage_state !== 'STORED' || p.validation_state !== 'PASSED')
          throw new AttendanceError(
            409,
            'EVIDENCE_INELIGIBLE',
            'Photo is unavailable',
          );
        let plaintext: Buffer;
        try {
          plaintext = this.crypto.decrypt(
            p.object_key.toString('hex'),
            await this.storage.read(p.object_key.toString('hex')),
            {
              source: p.source,
              mediaType: p.media_type,
              byteSize: p.byte_size,
              width: p.width_px,
              height: p.height_px,
              keyId: p.key_id,
              envelopeVersion: p.envelope_version,
            },
          );
        } catch (e) {
          this.log.error('Private evidence read/authentication failed');
          throw new AttendanceError(
            503,
            (e as NodeJS.ErrnoException).code === 'ENOENT'
              ? 'EVIDENCE_MISSING'
              : 'EVIDENCE_UNREADABLE',
            'Photo cannot be retrieved',
          );
        }
        try {
          await tx.query(
            "INSERT INTO evidence_audit(event_id,actor_employee_id,action) VALUES (?,?,'PHOTO_ACCESSED')",
            [id, actor.id],
          );
          const [valid] = await tx.query(
            'SELECT expires_at>UTC_TIMESTAMP(6) ok FROM photo_evidence WHERE event_id=?',
            [id],
          );
          if (!Number(valid.ok))
            throw new AttendanceError(
              410,
              'EVIDENCE_EXPIRED',
              'Photo retention has ended',
            );
          released = plaintext;
          return plaintext;
        } catch (e) {
          plaintext.fill(0);
          throw e;
        }
      });
    } catch (e) {
      released?.fill(0);
      throw e;
    }
  }
}
