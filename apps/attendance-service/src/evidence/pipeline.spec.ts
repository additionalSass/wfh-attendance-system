import {
  mkdtemp,
  rm,
  readFile,
  chmod,
  writeFile,
  symlink,
  utimes,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  generateKeyPairSync,
  encapsulate,
  decapsulate,
  randomBytes,
} from 'node:crypto';
import sharp from 'sharp';
import { EvidenceCrypto, type ImageContext } from './crypto.js';
import { PrivateStorage } from './storage.js';
import { PhotoProcessor, imageDefaults } from './image.js';
import { ImageWorkers } from './workers.js';
const fixture = () => readFile(resolve('test/fixtures/astronaut.png'));
const model = resolve('models/ultraface-rfb-320.onnx');
const context: ImageContext = {
  source: 'MANUAL',
  digest: 'a'.repeat(64),
  mediaType: 'image/png',
  byteSize: 100,
  width: 512,
  height: 512,
};
const id = 'a'.repeat(32);
const expected = { ...context, keyId: 'old', envelopeVersion: 1 };
const pair = () => generateKeyPairSync('ml-kem-768');
describe('Native standardized KEM and authenticated evidence envelope', () => {
  let c: EvidenceCrypto, photo: Buffer, envelope: Buffer;
  const old = pair(),
    next = pair();
  beforeAll(async () => {
    c = new EvidenceCrypto('old');
    c.add('old', old.publicKey, old.privateKey);
    photo = await fixture();
    envelope = c.encrypt(id, context, {
      bytes: photo,
      width: 512,
      height: 512,
    });
  });
  it('encapsulates and decapsulates actual ML-KEM-768 secrets', () => {
    const k = encapsulate(old.publicKey);
    expect(k.ciphertext.length).toBe(1088);
    expect(decapsulate(old.privateKey, k.ciphertext)).toEqual(k.sharedKey);
  });
  it('round trips a real image and randomizes identical plaintext', () => {
    expect(c.decrypt(id, envelope, expected).equals(photo)).toBe(true);
    expect(
      c
        .encrypt(id, context, { bytes: photo, width: 512, height: 512 })
        .equals(envelope),
    ).toBe(false);
  });
  it('retains old decryption while activating a new encryption key', () => {
    const rotated = new EvidenceCrypto('next');
    rotated.add('old', old.publicKey, old.privateKey);
    rotated.add('next', next.publicKey, next.privateKey);
    expect(rotated.decrypt(id, envelope, expected).equals(photo)).toBe(true);
    const e = rotated.encrypt(id, context, {
      bytes: photo,
      width: 512,
      height: 512,
    });
    expect(
      rotated.decrypt(id, e, { ...expected, keyId: 'next' }).equals(photo),
    ).toBe(true);
  });
  it('rejects a mismatched key pair and a wrong but internally valid private key', () => {
    expect(() => c.add('bad', old.publicKey, next.privateKey)).toThrow();
    const wrong = new EvidenceCrypto('old');
    wrong.add('old', next.publicKey, next.privateKey);
    expect(() => wrong.decrypt(id, envelope, expected)).toThrow();
  });
  it.each([
    'ciphertext',
    'tag',
    'nonce',
    'salt',
    'kem',
    'context',
    'version',
    'algorithm',
    'oversized',
  ])('rejects altered %s', (field) => {
    const e = Buffer.from(envelope),
      n = e.readUInt32BE(8),
      h = JSON.parse(e.subarray(12, 12 + n).toString());
    if (field === 'ciphertext' || field === 'tag') {
      e[field === 'tag' ? e.length - 1 : 12 + n] ^= 1;
      expect(() => c.decrypt(id, e, expected)).toThrow();
      return;
    }
    const positions: Record<string, number> = {
      nonce: 19,
      salt: 18,
      kem: 17,
      context: 8,
      version: 1,
      algorithm: 2,
      oversized: 17,
    };
    const p = positions[field];
    h[p] =
      field === 'version'
        ? 2
        : field === 'oversized'
          ? 'A'.repeat(10000)
          : String(h[p]).replace(/^./u, (first) => (first === 'X' ? 'Y' : 'X'));
    const header = Buffer.from(JSON.stringify(h)),
      prefix = Buffer.from(e.subarray(0, 12));
    prefix.writeUInt32BE(header.length, 8);
    expect(() =>
      c.decrypt(
        id,
        Buffer.concat([prefix, header, e.subarray(12 + n)]),
        expected,
      ),
    ).toThrow();
  });
  it('rejects substitution, unknown keys and truncated objects', () => {
    expect(() => c.decrypt('b'.repeat(32), envelope, expected)).toThrow();
    expect(() =>
      c.decrypt(id, envelope, { ...expected, keyId: 'unknown' }),
    ).toThrow();
    expect(() => c.decrypt(id, envelope.subarray(0, 100), expected)).toThrow();
  });
  it('rejects missing or unsafe key configuration', async () => {
    await expect(
      EvidenceCrypto.load('/missing/keys.json', 'old'),
    ).rejects.toThrow();
    expect(() => new EvidenceCrypto('../key')).toThrow();
  });
});
describe('Actual local image decoding and UltraFace inference', () => {
  let processor: PhotoProcessor, png: Buffer, jpeg: Buffer;
  beforeAll(async () => {
    processor = await PhotoProcessor.create(model);
    png = await fixture();
    jpeg = await sharp(png).jpeg().toBuffer();
  });
  afterAll(async () => {
    await processor?.close();
  });
  it.each(['png', 'jpeg'])(
    'accepts a detectable face in %s, strips metadata and preserves input type',
    async (format) => {
      const p = await processor.process(format === 'png' ? png : jpeg);
      expect(p.mediaType).toBe('image/' + format);
      const m = await sharp(p.bytes).metadata();
      expect(m.format).toBe('jpeg');
      expect(m.exif).toBeUndefined();
      expect(m.icc).toBeUndefined();
    },
  );
  it.each([
    'empty',
    'random',
    'truncated png',
    'truncated jpeg',
    'gif',
    'svg',
    'oversize',
    'dimensions',
    'pixels',
    'animated',
  ])('rejects %s', async (kind) => {
    const samples: Record<string, Buffer> = {
      empty: Buffer.alloc(0),
      random: Buffer.from('image/jpeg is not an image'),
      'truncated png': png.subarray(0, png.length / 2),
      'truncated jpeg': jpeg.subarray(0, jpeg.length / 2),
      gif: Buffer.from(
        'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
        'base64',
      ),
      svg: Buffer.from('<svg width="2" height="2"></svg>'),
      oversize: Buffer.alloc(5242881),
    };
    if (kind === 'dimensions')
      samples[kind] = await sharp({
        create: { width: 8193, height: 1, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer();
    if (kind === 'pixels')
      samples[kind] = await sharp({
        create: { width: 4500, height: 4500, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer();
    if (kind === 'animated')
      samples[kind] = await sharp(Buffer.concat([png, png]), {
        raw: { width: 512, height: 1024, channels: 3, pageHeight: 512 },
      })
        .gif()
        .toBuffer()
        .catch(() => samples.gif);
    await expect(processor.process(samples[kind])).rejects.toMatchObject({
      code: 'INVALID_PHOTO',
    });
  });
  it('rejects an image with no face', async () => {
    const b = await sharp({
      create: { width: 512, height: 512, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    await expect(processor.process(b)).rejects.toMatchObject({
      code: 'NO_FACE_DETECTED',
    });
  });
  it('corrects EXIF orientation before detection and removes private EXIF', async () => {
    const rotated = await sharp(png)
      .rotate(90)
      .withMetadata({
        orientation: 8,
        exif: { IFD0: { Artist: 'private fixture' } },
      })
      .jpeg()
      .toBuffer();
    const p = await processor.process(rotated);
    expect((await sharp(p.bytes).metadata()).exif).toBeUndefined();
  });
  it('enforces normalized output limit and confidence threshold', async () => {
    const small = await PhotoProcessor.create(model, {
      ...imageDefaults,
      maxOutput: 1024,
    });
    const strict = await PhotoProcessor.create(model, {
      ...imageDefaults,
      threshold: 1,
    });
    try {
      await expect(small.process(png)).rejects.toMatchObject({
        code: 'INVALID_PHOTO',
      });
      await expect(strict.process(png)).rejects.toMatchObject({
        code: 'NO_FACE_DETECTED',
      });
    } finally {
      await small.close();
      await strict.close();
    }
  });
  it('accepts multiple detectable faces and rejects animated PNG control chunks', async () => {
    const half = await sharp(png).resize(256, 256).toBuffer();
    const multiple = await sharp({
      create: { width: 512, height: 256, channels: 3, background: 'white' },
    })
      .composite([
        { input: half, left: 0, top: 0 },
        { input: half, left: 256, top: 0 },
      ])
      .png()
      .toBuffer();
    expect((await processor.process(multiple)).bytes.length).toBeGreaterThan(0);
    const animationChunk = Buffer.alloc(20);
    animationChunk.writeUInt32BE(8);
    animationChunk.write('acTL', 4);
    await expect(
      processor.process(
        Buffer.concat([png.subarray(0, 33), animationChunk, png.subarray(33)]),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_PHOTO' });
  });
  it('kills timed-out native processing and closes its worker', async () => {
    const workers = new ImageWorkers(model, 1, {
      ...imageDefaults,
      timeoutMs: 1,
    });
    await workers.initialize();
    try {
      await expect(workers.process(png)).rejects.toThrow(/unavailable/);
    } finally {
      workers.close();
    }
  });
  it('fails closed on model integrity and inference errors', async () => {
    await expect(
      PhotoProcessor.create(resolve('test/fixtures/astronaut.png')),
    ).rejects.toThrow(/integrity/);
    const closed = await PhotoProcessor.create(model);
    await closed.close();
    await expect(closed.process(png)).rejects.toMatchObject({
      code: 'DETECTOR_UNAVAILABLE',
    });
  });
  it('bounds actual worker concurrency without a request queue', async () => {
    const workers = new ImageWorkers(model, 1);
    await workers.initialize();
    try {
      const first = workers.process(png);
      await expect(workers.process(png)).rejects.toThrow(/busy/);
      expect((await first).bytes.length).toBeGreaterThan(100);
    } finally {
      workers.close();
    }
  });
});
describe('Private atomic encrypted storage', () => {
  let root: string, store: PrivateStorage;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wfh-evidence-'));
    store = new PrivateStorage(root);
    await store.initialize();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it('persists across instance restarts with restrictive permissions and no overwrite', async () => {
    await store.put(id, Buffer.from('ciphertext'));
    const restarted = new PrivateStorage(root);
    await restarted.initialize();
    expect((await restarted.read(id)).toString()).toBe('ciphertext');
    await expect(restarted.put(id, Buffer.from('other'))).rejects.toThrow();
    expect((await store.read(id)).toString()).toBe('ciphertext');
  });
  it.each(['../x', 'A'.repeat(32), '', '/etc/passwd'])(
    'rejects unsafe identifier %s',
    async (s) => {
      await expect(store.put(s, Buffer.from('x'))).rejects.toThrow();
    },
  );
  it('rejects symlinks and unsafe permissions', async () => {
    await store.delete(id);
    await symlink('/etc/passwd', join(root, id.slice(0, 2), id + '.evidence'));
    await expect(store.read(id)).rejects.toThrow();
    await chmod(root, 0o755);
    await expect(store.initialize()).rejects.toThrow();
  });
  it('handles missing objects, orphan parts and repeated deletion', async () => {
    await expect(store.read(id)).rejects.toMatchObject({ code: 'ENOENT' });
    await store.delete(id);
    await writeFile(join(root, id.slice(0, 2), id + '.part'), 'partial', {
      mode: 0o600,
    });
    await utimes(join(root, id.slice(0, 2), id + '.part'), 0, 0);
    const f = [];
    for await (const x of store.candidates()) f.push(x);
    expect(f).toHaveLength(1);
    await store.delete(id);
    await store.delete(id);
  });
  it('does not publish when staging write cannot start', async () => {
    await store.delete(id);
    await writeFile(join(root, id.slice(0, 2), id + '.part'), randomBytes(16));
    await expect(store.put(id, Buffer.from('encrypted'))).rejects.toThrow();
    await expect(store.read(id)).rejects.toThrow();
  });
});
