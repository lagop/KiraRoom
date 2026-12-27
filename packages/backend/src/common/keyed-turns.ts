/**
 * Runs work one at a time per key, in the order asked for, inside this
 * process. Different keys do not wait for each other.
 *
 * It does not replace a lock in the database (another process does not see
 * it): it keeps the waiting out of the connection pool. A failure is its
 * own caller's; the next in line runs all the same.
 */
export class KeyedTurns {
  private readonly last = new Map<string, Promise<unknown>>();

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.last.get(key);
    const mine = before ? before.then(work, work) : work();
    // What the next one waits for never rejects, so nobody inherits an error.
    const settled = mine.then(
      () => undefined,
      () => undefined,
    );
    this.last.set(key, settled);
    void settled.then(() => {
      // Last in line: nothing is kept for a key nobody is waiting on.
      if (this.last.get(key) === settled) this.last.delete(key);
    });
    return mine;
  }

  /** Keys with work running or waiting. */
  get size(): number {
    return this.last.size;
  }
}
