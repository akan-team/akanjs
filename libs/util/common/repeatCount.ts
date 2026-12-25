//* Finds a call that goes round in a circle: the same one at least `most` times in every one of `windows` spans in a row. A person's burst (a folder of files, a fast scroll) fills one span and ends; a circle fills them all.
export class RepeatCount {
  static readonly most = 100;
  static readonly spanMs = 10_000;
  static readonly windows = 3;
  readonly #counts = new Map<string, number>();
  readonly #streaks = new Map<string, number>();
  #spanAt: number | null = null;

  //? Calls come in with their own times, so a span ends by the first call after it and needs no timer.
  add(name: string, at: number) {
    this.#spanAt ??= at;
    const found = at - this.#spanAt >= RepeatCount.spanMs ? this.#closeSpan(at) : [];
    this.#counts.set(name, (this.#counts.get(name) ?? 0) + 1);
    return found;
  }

  #closeSpan(at: number) {
    const isNextSpan = at - (this.#spanAt ?? at) < 2 * RepeatCount.spanMs;
    const found: { name: string; num: number }[] = [];
    const streaks = new Map<string, number>();
    for (const [name, num] of this.#counts) {
      if (num < RepeatCount.most) continue;
      const streak = (this.#streaks.get(name) ?? 0) + 1;
      if (streak >= RepeatCount.windows) found.push({ name, num });
      if (isNextSpan) streaks.set(name, streak);
    }
    this.#streaks.clear();
    for (const [name, streak] of streaks) this.#streaks.set(name, streak);
    this.#counts.clear();
    this.#spanAt = at;
    return found;
  }
}
