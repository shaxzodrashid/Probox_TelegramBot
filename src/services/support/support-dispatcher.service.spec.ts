import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { SupportDispatcherService as dispatcher } from './support-dispatcher.service';
import { logger } from '../../utils/logger';

test('limits support work, pauses polling at capacity, and drains each chat in order after errors', async (t) => {
  const errors = t.mock.method(logger, 'error', () => {});
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen: number[] = [];
  let active = 0;
  let peak = 0;
  const pending = Array.from({ length: 64 }, (_, id) =>
    dispatcher.enqueue({
      userTelegramId: id % 16,
      label: String(id),
      job: async () => {
        active++;
        peak = Math.max(peak, active);
        await gate;
        seen.push(id);
        active--;
        if (id === 0) throw new Error('simulated failure');
      },
    }),
  );
  let resumed = false;
  const full = pending[63].then(() => {
    resumed = true;
  });
  await Promise.all(pending.slice(0, 63));
  await setImmediate();
  assert.equal(resumed, false);
  assert.equal(active, 8);
  release();
  await full;
  await Promise.all(Array.from({ length: 16 }, (_, id) => dispatcher.whenIdle(id)));
  assert.equal(peak, 8);
  assert.equal(errors.mock.callCount(), 1);
  for (let id = 0; id < 16; id++) {
    assert.deepEqual(
      seen.filter((i) => i % 16 === id),
      [id, id + 16, id + 32, id + 48],
    );
  }
});
