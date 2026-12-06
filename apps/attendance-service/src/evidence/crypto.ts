import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  encapsulate,
  decapsulate,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';

export const MAX_OBJECT = 6 * 1024 * 1024;
export const keyPattern = /^[a-zA-Z0-9_-]{1,64}$/u;
export const objectPattern = /^[0-9a-f]{32}$/u;
export interface ImageContext {
  source: 'CAMERA' | 'MANUAL';
  digest: string;
  mediaType: string;
  byteSize: number;
  width: number;
  height: number;
}
export interface StoredImage {
  bytes: Buffer;
  width: number;
  height: number;
}
async function protectedFile(path: string) {
  if (!path || !path.startsWith('/'))
    throw new Error('Absolute key paths required');
  const dir = await lstat(dirname(path));
  if (
    !dir.isDirectory() ||
    dir.isSymbolicLink() ||
    dir.mode & 0o077 ||
    (await realpath(dirname(path))) !== dirname(path)
  )
    throw new Error('Key directory must be private');
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = await f.stat();
    if (!s.isFile() || s.mode & 0o077 || s.size > 65536)
      throw new Error('Key file must be private and bounded');
    return await f.readFile();
  } finally {
    await f.close();
  }
}
export class EvidenceCrypto {
  private keys = new Map<
    string,
    { publicKey: KeyObject; privateKey: KeyObject }
  >();
  constructor(readonly active: string) {
    if (!keyPattern.test(active)) throw new Error('Invalid active key ID');
  }
  static async load(manifestPath: string, active: string) {
    if (!manifestPath?.startsWith('/'))
      throw new Error('Absolute key manifest path required');
    const manifest: unknown = JSON.parse(
      (await protectedFile(resolve(manifestPath))).toString(),
    );
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
      throw new Error('Invalid key manifest');
    const crypto = new EvidenceCrypto(active);
    const entries = Object.entries(manifest);
    if (!entries.length || entries.length > 32)
      throw new Error('Invalid key count');
    for (const [id, files] of entries) {
      if (
        !keyPattern.test(id) ||
        !Array.isArray(files) ||
        files.length !== 2 ||
        !files.every((f) => typeof f === 'string' && basename(f) === f)
      )
        throw new Error('Invalid key mapping');
      const pub = await protectedFile(resolve(dirname(manifestPath), files[0]));
      const priv = await protectedFile(
        resolve(dirname(manifestPath), files[1]),
      );
      try {
        crypto.add(id, createPublicKey(pub), createPrivateKey(priv));
      } finally {
        priv.fill(0);
      }
    }
    if (!crypto.keys.has(active)) throw new Error('Active key missing');
    return crypto;
  }
  add(id: string, publicKey: KeyObject, privateKey: KeyObject) {
    if (
      !keyPattern.test(id) ||
      this.keys.has(id) ||
      publicKey.asymmetricKeyType !== 'ml-kem-768' ||
      privateKey.asymmetricKeyType !== 'ml-kem-768'
    )
      throw new Error('Invalid ML-KEM key');
    const { sharedKey, ciphertext } = encapsulate(publicKey);
    const recovered = decapsulate(privateKey, ciphertext);
    try {
      if (!timingSafeEqual(sharedKey, recovered))
        throw new Error('Key pair mismatch');
    } finally {
      sharedKey.fill(0);
      recovered.fill(0);
    }
    this.keys.set(id, { publicKey, privateKey });
  }
  encrypt(id: string, context: ImageContext, image: StoredImage) {
    if (!objectPattern.test(id) || image.bytes.length > 5 * 1024 * 1024)
      throw new Error('Invalid object');
    const recipient = this.keys.get(this.active);
    if (!recipient) throw new Error('Active key unavailable');
    const { ciphertext: kem, sharedKey } = encapsulate(recipient.publicKey);
    const salt = randomBytes(32),
      nonce = randomBytes(12);
    const h = [
      'WFH-EVIDENCE',
      1,
      'ML-KEM-768',
      'HKDF-SHA-384',
      'AES-256-GCM',
      id,
      this.active,
      context.source,
      context.digest,
      context.mediaType,
      context.byteSize,
      context.width,
      context.height,
      'image/jpeg',
      image.bytes.length,
      image.width,
      image.height,
      kem.toString('base64'),
      salt.toString('base64'),
      nonce.toString('base64'),
    ];
    const header = Buffer.from(JSON.stringify(h)),
      prefix = Buffer.alloc(12);
    prefix.write('WFHEV001');
    prefix.writeUInt32BE(header.length, 8);
    const aad = Buffer.concat([prefix, header]);
    const key = this.derive(sharedKey, salt, id, this.active);
    try {
      const cipher = createCipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      });
      cipher.setAAD(aad);
      return Buffer.concat([
        aad,
        cipher.update(image.bytes),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
    } finally {
      sharedKey.fill(0);
      key.fill(0);
    }
  }
  decrypt(
    id: string,
    object: Buffer,
    expected: Omit<ImageContext, 'digest'> & {
      keyId: string;
      envelopeVersion: number;
    },
  ) {
    if (
      !objectPattern.test(id) ||
      object.length > MAX_OBJECT ||
      object.length < 28 ||
      object.subarray(0, 8).toString() !== 'WFHEV001'
    )
      throw new Error('Invalid envelope');
    const length = object.readUInt32BE(8);
    if (length < 100 || length > 4096 || 12 + length + 16 >= object.length)
      throw new Error('Invalid envelope size');
    const aad = object.subarray(0, 12 + length);
    const h: unknown = JSON.parse(object.subarray(12, 12 + length).toString());
    if (
      !Array.isArray(h) ||
      h.length !== 20 ||
      JSON.stringify(h) !== object.subarray(12, 12 + length).toString()
    )
      throw new Error('Invalid header');
    if (
      h[0] !== 'WFH-EVIDENCE' ||
      h[1] !== 1 ||
      expected.envelopeVersion !== 1 ||
      h[2] !== 'ML-KEM-768' ||
      h[3] !== 'HKDF-SHA-384' ||
      h[4] !== 'AES-256-GCM' ||
      h[5] !== id ||
      h[6] !== expected.keyId ||
      h[7] !== expected.source ||
      !/^[a-f0-9]{64}$/u.test(h[8]) ||
      h[9] !== expected.mediaType ||
      h[10] !== expected.byteSize ||
      h[11] !== expected.width ||
      h[12] !== expected.height ||
      h[13] !== 'image/jpeg' ||
      h[14] !== object.length - aad.length - 16 ||
      ![h[15], h[16]].every((n) => Number.isInteger(n) && n > 0 && n <= 8192)
    )
      throw new Error('Envelope context mismatch');
    const decode = (s: unknown, n: number) => {
      if (typeof s !== 'string' || s.length !== 4 * Math.ceil(n / 3))
        throw new Error('Invalid field');
      const b = Buffer.from(s, 'base64');
      if (b.length !== n || b.toString('base64') !== s)
        throw new Error('Invalid field');
      return b;
    };
    const kem = decode(h[17], 1088),
      salt = decode(h[18], 32),
      nonce = decode(h[19], 12);
    const recipient = this.keys.get(h[6]);
    if (!recipient) throw new Error('Unknown key');
    const shared = decapsulate(recipient.privateKey, kem),
      key = this.derive(shared, salt, id, h[6]);
    let partial: Buffer | undefined;
    try {
      const cipher = createDecipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      });
      cipher.setAAD(aad);
      cipher.setAuthTag(object.subarray(-16));
      partial = cipher.update(object.subarray(aad.length, -16));
      return Buffer.concat([partial, cipher.final()]);
    } finally {
      shared.fill(0);
      key.fill(0);
      partial?.fill(0);
    }
  }
  private derive(shared: Buffer, salt: Buffer, id: string, keyId: string) {
    return Buffer.from(
      hkdfSync(
        'sha384',
        shared,
        salt,
        Buffer.from(JSON.stringify(['WFH-EVIDENCE-KEY', 1, id, keyId])),
        32,
      ),
    );
  }
}
