/** Runs `worker` for every index with at most `concurrency` in flight. Stops scheduling once `shouldStop()` is true. */
export async function runPool(
  count: number,
  concurrency: number,
  worker: (index: number) => Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (!shouldStop()) {
      const index = next++;
      if (index >= count) return;
      await worker(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, lane));
}

/** Simple FIFO semaphore used to cap concurrent scans. */
export class Semaphore {
  private waiters: Array<() => void> = [];
  private active = 0;

  constructor(private readonly max: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}
