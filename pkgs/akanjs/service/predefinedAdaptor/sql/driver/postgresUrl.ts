export class PostgresUrl {
  //? postgres.js keeps a URL's `max` a string and sizes its pool with `Array(max)`, so `?max=20` held one connection.
  static poolSizeOf(url: string) {
    const max = Number(/[?&]max=(\d+)(?:&|$)/.exec(url)?.[1]);
    return max > 0 ? { max } : {};
  }

  /** Whether the URL says itself how statements are prepared. */
  static namesPrepare(url: string) {
    return /[?&]prepare=/.test(url);
  }
}
