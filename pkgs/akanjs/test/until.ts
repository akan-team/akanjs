export type Settled<T> = Exclude<Awaited<T>, undefined | null | false>;

export const until = async <T>(read: () => T, timeoutMs = 5_000, intervalMs = 50): Promise<Settled<T>> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined && value !== null && value !== false) return value as Settled<T>;
    if (Date.now() >= deadline)
      throw new Error(`until: the awaited state did not come within ${timeoutMs}ms (last read: ${String(value)})`);
    await Bun.sleep(intervalMs);
  }
};
