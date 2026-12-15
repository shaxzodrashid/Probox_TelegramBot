import { limitConcurrency } from '../../utils/concurrency';
import { logger } from '../../utils/logger';

export class SupportDispatcherService {
  private static readonly userPipelines = new Map<number, Promise<void>>();
  private static readonly run = limitConcurrency(8);
  private static pending = 0;
  private static readonly waiting: Array<() => void> = [];

  static enqueue(params: {
    userTelegramId: number;
    label: string;
    job: () => Promise<void>;
  }): Promise<void> {
    const { userTelegramId, job, label } = params;
    const previous = this.userPipelines.get(userTelegramId) || Promise.resolve();
    const current = previous
      .then(() => this.run(job))
      .catch((error) =>
        logger.error(
          `[SUPPORT_DISPATCHER] Job "${label}" failed for user ${userTelegramId}`,
          error,
        ),
      )
      .finally(() => {
        if (this.userPipelines.get(userTelegramId) === current)
          this.userPipelines.delete(userTelegramId);
        this.pending--;
        this.waiting.shift()?.();
      });
    this.userPipelines.set(userTelegramId, current);

    // Long polling awaits each update. While providers are slow, pause intake
    // after acknowledgement instead of retaining arbitrarily many contexts.
    if (++this.pending >= 64) return new Promise((resolve) => this.waiting.push(resolve));
    return Promise.resolve();
  }

  static async whenIdle(userTelegramId: number): Promise<void> {
    await this.userPipelines.get(userTelegramId);
  }
}
