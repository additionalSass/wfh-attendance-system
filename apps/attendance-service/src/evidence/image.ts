import sharp from 'sharp';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
export const MODEL_SHA256 =
  '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017';
export interface ImageLimits {
  maxDimension: number;
  maxPixels: number;
  maxOutput: number;
  threshold: number;
  timeoutMs: number;
}
export const imageDefaults: ImageLimits = {
  maxDimension: 8192,
  maxPixels: 20000000,
  maxOutput: 5 * 1024 * 1024,
  threshold: 0.9,
  timeoutMs: 8000,
};
export class ImageFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export class PhotoProcessor {
  private constructor(
    private readonly detector: InferenceSession,
    private readonly limits: ImageLimits,
  ) {}
  static async create(model: string, limits = imageDefaults) {
    const bytes = await readFile(model);
    if (createHash('sha256').update(bytes).digest('hex') !== MODEL_SHA256)
      throw new Error('Model integrity failure');
    sharp.cache(false);
    sharp.concurrency(1);
    const session = await InferenceSession.create(bytes, {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      executionMode: 'sequential',
      logSeverityLevel: 3,
    });
    if (
      session.inputNames.join() !== 'input' ||
      !session.outputNames.includes('scores')
    )
      throw new Error('Unexpected detector contract');
    return new PhotoProcessor(session, limits);
  }
  async close() {
    await this.detector.release();
  }
  async process(bytes: Buffer) {
    if (!bytes.length || bytes.length > 5 * 1024 * 1024)
      throw new ImageFailure('INVALID_PHOTO');
    const start = performance.now();
    const options = {
      failOn: 'warning' as const,
      limitInputPixels: this.limits.maxPixels,
      sequentialRead: true,
    };
    let metadata, normalized;
    try {
      // APNG is not consistently reported as multi-page by libpng. Reject its animation control chunk.
      if (
        bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ) {
        let offset = 8,
          ended = false;
        while (offset + 12 <= bytes.length) {
          const length = bytes.readUInt32BE(offset),
            type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
          if (length > bytes.length - offset - 12 || type === 'acTL')
            throw new Error('Invalid or animated PNG');
          offset += length + 12;
          if (type === 'IEND') {
            ended = true;
            break;
          }
        }
        if (!ended || offset !== bytes.length)
          throw new Error('Truncated or trailing PNG content');
      }
      metadata = await sharp(bytes, options).metadata();
      if (
        !['jpeg', 'png'].includes(metadata.format) ||
        (metadata.pages ?? 1) !== 1 ||
        !metadata.width ||
        !metadata.height ||
        metadata.width > this.limits.maxDimension ||
        metadata.height > this.limits.maxDimension ||
        metadata.width * metadata.height > this.limits.maxPixels
      )
        throw new Error('Unsupported image');
      normalized = await sharp(bytes, options)
        .autoOrient()
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .jpeg({ quality: 90 })
        .timeout({
          seconds: Math.max(1, Math.floor(this.limits.timeoutMs / 1000)),
        })
        .toBuffer({ resolveWithObject: true });
      if (normalized.data.length > this.limits.maxOutput)
        throw new Error('Output too large');
    } catch {
      throw new ImageFailure('INVALID_PHOTO');
    }
    const decodedMs = performance.now() - start;
    const rgb = await sharp(normalized.data)
      .resize(320, 240, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();
    const pixels = 320 * 240,
      input = new Float32Array(3 * pixels);
    for (let i = 0; i < pixels; i++)
      for (let c = 0; c < 3; c++)
        input[c * pixels + i] = (rgb[3 * i + c] - 127) / 128;
    let scores;
    const inferenceStart = performance.now();
    try {
      const output = await this.detector.run({
        input: new Tensor('float32', input, [1, 3, 240, 320]),
      });
      scores = output.scores;
      if (scores.type !== 'float32' || scores.data.length !== 8840)
        throw new Error('Invalid output');
    } catch {
      throw new ImageFailure('DETECTOR_UNAVAILABLE');
    }
    let found = false;
    for (let i = 1; i < scores.data.length; i += 2)
      if (
        Number.isFinite(scores.data[i]) &&
        Number(scores.data[i]) >= this.limits.threshold
      ) {
        found = true;
        break;
      }
    if (!found) throw new ImageFailure('NO_FACE_DETECTED');
    return {
      bytes: normalized.data,
      width: normalized.info.width,
      height: normalized.info.height,
      inputWidth: metadata.width,
      inputHeight: metadata.height,
      mediaType:
        metadata.format === 'jpeg'
          ? ('image/jpeg' as const)
          : ('image/png' as const),
      decodedMs,
      inferenceMs: performance.now() - inferenceStart,
    };
  }
}
