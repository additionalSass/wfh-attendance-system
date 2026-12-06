import { fork, type ChildProcess } from 'node:child_process';
import { AttendanceError } from '../attendance/input.js';
import {
  imageDefaults,
  type ImageLimits,
  type PhotoProcessor,
} from './image.js';
type Result = Awaited<ReturnType<PhotoProcessor['process']>>;
interface Slot {
  child: ChildProcess;
  busy: boolean;
  ready: boolean;
}
export class ImageWorkers {
  private slots: Slot[] = [];
  private closed = false;
  constructor(
    private readonly model: string,
    private readonly size = 2,
    private readonly limits: ImageLimits = imageDefaults,
  ) {}
  async initialize() {
    await Promise.all(Array.from({ length: this.size }, () => this.spawn()));
  }
  private async spawn() {
    const child = fork(
      new URL('../../dist/evidence/image-worker.js', import.meta.url),
      [],
      {
        serialization: 'advanced',
        execArgv: ['--max-old-space-size=192'],
        env: {
          PATH: process.env.PATH,
          EVIDENCE_MODEL_FILE: this.model,
          EVIDENCE_WORKER_LIMITS: JSON.stringify(this.limits),
        },
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      },
    );
    const slot: Slot = { child, busy: false, ready: false };
    this.slots.push(slot);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Detector initialization timed out'));
      }, 20000);
      child.once('message', (m: { ready?: boolean }) => {
        clearTimeout(timer);
        if (m.ready) {
          slot.ready = true;
          resolve();
        } else reject(new Error('Detector initialization failed'));
      });
      child.once('error', () => {
        clearTimeout(timer);
        reject(new Error('Detector initialization failed'));
      });
      child.once('exit', () => {
        clearTimeout(timer);
        slot.ready = false;
        reject(new Error('Detector exited'));
      });
    });
  }
  async process(bytes: Buffer): Promise<Result> {
    const slot = this.slots.find((s) => s.ready && !s.busy);
    if (!slot || this.closed)
      throw new AttendanceError(
        503,
        'EVIDENCE_BUSY',
        'Photo processing is busy; retry with the same key',
      );
    slot.busy = true;
    try {
      return await new Promise<Result>((resolve, reject) => {
        const fail = () =>
          reject(
            new AttendanceError(
              503,
              'DETECTOR_UNAVAILABLE',
              'Photo validation is unavailable',
            ),
          );
        const timer = setTimeout(() => {
          slot.ready = false;
          slot.child.kill('SIGKILL');
          fail();
        }, this.limits.timeoutMs);
        const message = (m: { result?: Result; error?: string }) => {
          cleanup();
          if (m.result) resolve(m.result);
          else
            reject(
              new AttendanceError(
                m.error === 'DETECTOR_UNAVAILABLE' ? 503 : 400,
                m.error ?? 'DETECTOR_UNAVAILABLE',
                m.error === 'NO_FACE_DETECTED'
                  ? 'A detectable face is required'
                  : 'Photo validation failed',
              ),
            );
        };
        const exit = () => {
          cleanup();
          fail();
        };
        const cleanup = () => {
          clearTimeout(timer);
          slot.child.off('message', message);
          slot.child.off('exit', exit);
          slot.child.off('error', exit);
        };
        slot.child.once('message', message);
        slot.child.once('exit', exit);
        slot.child.once('error', exit);
        slot.child.send(bytes, (err) => {
          if (err) exit();
        });
      });
    } finally {
      slot.busy = false;
      if (!slot.ready && !this.closed) {
        this.slots = this.slots.filter((s) => s !== slot);
        void this.spawn().catch(() => {});
      }
    }
  }
  close() {
    this.closed = true;
    for (const s of this.slots) s.child.kill('SIGKILL');
  }
}
