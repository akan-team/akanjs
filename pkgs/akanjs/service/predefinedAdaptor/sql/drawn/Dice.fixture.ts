/** The same choices for the same seed, on every machine. */
export class Dice {
  #state: number;

  constructor(seed: number) {
    this.#state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  }

  upTo(end: number) {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(this.#state ^ (this.#state >>> 15), this.#state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * end);
  }

  isIn(times: number, of: number) {
    return this.upTo(of) < times;
  }

  of<T>(items: readonly T[]): T {
    return items[this.upTo(items.length)] as T;
  }

  weighed<T>(choices: readonly (readonly [weight: number, item: T])[]): T {
    let at = this.upTo(choices.reduce((total, [weight]) => total + weight, 0));
    return (choices.find(([weight]) => (at -= weight) < 0) ?? choices[0])[1];
  }

  some<T>(items: readonly T[], least: number, most: number): T[] {
    return Array.from({ length: least + this.upTo(most - least + 1) }, () => this.of(items));
  }

  pick<T>(items: readonly T[], least: number, most: number): T[] {
    const left = [...items];
    const count = Math.min(items.length, least + this.upTo(most - least + 1));
    return Array.from({ length: count }, () => left.splice(this.upTo(left.length), 1)[0] as T);
  }

  maybe<T>(times: number, of: number, make: () => T): T | undefined {
    return this.isIn(times, of) ? make() : undefined;
  }
}
