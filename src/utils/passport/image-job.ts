import { fork } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { limitConcurrency } from '../concurrency';

const metrics = channel('probox.image');

type ImageJob = 'ocr' | 'face';
type JobResult = { value: string | boolean; maxRSS: number } | { error: string };

// Native ONNX arenas and WASM heaps can outlive their JS wrappers. Wait for the
// entire process to exit before admitting another image, including after errors.
const runExclusive = limitConcurrency(1);

export function runImageJob(job: 'ocr', image: Buffer): Promise<string>;
export function runImageJob(job: 'face', image: Buffer): Promise<boolean>;
export function runImageJob(job: ImageJob, image: Buffer): Promise<string | boolean> {
  return runExclusive(
    () =>
      new Promise<string | boolean>((resolve, reject) => {
        const worker = require.resolve('./image-worker');
        const child = fork(worker, [job], {
          execArgv: [
            '--max-old-space-size=224',
            ...(worker.endsWith('.ts') ? ['-r', 'ts-node/register/transpile-only'] : []),
          ],
          serialization: 'advanced',
          timeout: 90_000,
          killSignal: 'SIGKILL',
        });
        let reply: JobResult | undefined;
        child.once('message', (message: JobResult) => {
          reply = message;
        });
        child.once('error', (error) => {
          reply = { error: error.message };
          child.kill('SIGKILL');
        });
        child.once('close', (code, signal) => {
          if (reply && 'error' in reply) return reject(new Error(reply.error));
          if (code !== 0 || !reply) {
            return reject(new Error('Image worker stopped: ' + (signal ?? code)));
          }
          metrics.publish({ job, maxRSS: reply.maxRSS });
          resolve(reply.value);
        });
        child.send(image);
      }),
  );
}
