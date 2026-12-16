/**
 * "Never break the host": every entry point of the kit (subscriptions, interceptors, observers, DOM handlers)
 * goes through a Guard. An exception is swallowed and counted; after `maxErrors` failures a label is switched off
 * and reported as "kit degraded" in the Overview, so a bug of the kit can never take the host application down.
 */
export class Guard {
  private readonly counts = new Map<string, number>();
  private readonly off = new Set<string>();
  private readonly listeners = new Set<() => void>();
  /** Last error message per label, for the "kit degraded" notice. */
  readonly lastErrors = new Map<string, string>();

  constructor(private readonly maxErrors = 5) {}

  /** Runs `fn`; returns `fallback` (undefined by default) if it throws or if the label has been switched off. */
  run<T>(label: string, fn: () => T): T | undefined;
  run<T>(label: string, fn: () => T, fallback: T): T;
  run<T>(label: string, fn: () => T, fallback?: T): T | undefined {
    if (this.off.has(label)) {
      return fallback;
    }
    try {
      return fn();
    } catch (error) {
      this.report(label, error);
      return fallback;
    }
  }

  /** Same as `run` for async functions. */
  async runAsync<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.off.has(label)) {
      return undefined;
    }
    try {
      return await fn();
    } catch (error) {
      this.report(label, error);
      return undefined;
    }
  }

  /** Wraps a callback once, e.g. for `addEventListener`. */
  wrap<A extends unknown[]>(label: string, fn: (...args: A) => void): (...args: A) => void {
    return (...args: A) => {
      this.run(label, () => fn(...args));
    };
  }

  /** Labels switched off after too many errors. */
  degraded(): string[] {
    return [...this.off];
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private report(label: string, error: unknown): void {
    const count = (this.counts.get(label) ?? 0) + 1;
    this.counts.set(label, count);
    this.lastErrors.set(label, error instanceof Error ? error.message : String(error));
    if (count >= this.maxErrors && !this.off.has(label)) {
      this.off.add(label);
      this.listeners.forEach((listener) => {
        try {
          listener();
        } catch {
          /* a listener must not break the guard either */
        }
      });
    }
  }
}
