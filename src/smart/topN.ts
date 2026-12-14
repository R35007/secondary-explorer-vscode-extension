/** Keeps the best `capacity` items according to `compare` (negative = a ranks before b). */
export class TopN<T> {
  private items: T[] = [];
  private dropped = false;

  constructor(
    private readonly capacity: number,
    private readonly compare: (a: T, b: T) => number,
  ) {}

  add(item: T): void {
    const items = this.items;
    if (items.length >= this.capacity && this.compare(item, items[items.length - 1]) >= 0) {
      this.dropped = true;
      return;
    }
    let lo = 0;
    let hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.compare(item, items[mid]) < 0) hi = mid;
      else lo = mid + 1;
    }
    items.splice(lo, 0, item);
    if (items.length > this.capacity) {
      items.pop();
      this.dropped = true;
    }
  }

  /** True when at least one item was discarded because of the capacity. */
  get truncated(): boolean {
    return this.dropped;
  }

  toArray(): T[] {
    return this.items.slice();
  }
}
