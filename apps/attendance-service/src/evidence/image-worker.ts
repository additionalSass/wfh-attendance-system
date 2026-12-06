import { PhotoProcessor } from './image.js';
const processor = await PhotoProcessor.create(
  process.env.EVIDENCE_MODEL_FILE!,
  JSON.parse(process.env.EVIDENCE_WORKER_LIMITS!),
);
process.send?.({ ready: true });
process.on('message', (bytes: Buffer) => {
  void processor
    .process(bytes)
    .then((result) => process.send?.({ result }))
    .catch((error: unknown) => {
      const code = (error as { code?: string }).code;
      process.send?.({
        error: ['INVALID_PHOTO', 'NO_FACE_DETECTED'].includes(code ?? '')
          ? code
          : 'DETECTOR_UNAVAILABLE',
      });
    });
});
process.on('disconnect', () => {
  void processor.close().finally(() => process.exit());
});
