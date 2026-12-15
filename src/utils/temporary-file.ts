import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Telegram may reopen the file for a delivery retry. Keep it in a private
// directory for just this operation, even when generation or upload fails.
export async function withTemporaryFile<T>(use: (path: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'probox-'));
  try {
    return await use(join(directory, 'document'));
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
