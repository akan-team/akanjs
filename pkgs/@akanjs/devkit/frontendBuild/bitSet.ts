/** A set of small whole numbers, for the comparisons a plan over every pair of chunks repeats. */
export class BitSet {
  readonly #words: Uint32Array;

  constructor(size: number, members: Iterable<number> = []) {
    this.#words = new Uint32Array(Math.ceil(size / 32));
    for (const member of members) this.add(member);
  }

  add(member: number): void {
    this.#words[member >>> 5] = this.#wordAt(member >>> 5) | (1 << (member & 31));
  }

  has(member: number): boolean {
    return (this.#wordAt(member >>> 5) & (1 << (member & 31))) !== 0;
  }

  addAll(other: BitSet): void {
    for (let index = 0; index < this.#words.length; index++)
      this.#words[index] = this.#wordAt(index) | other.#wordAt(index);
  }

  keepShared(other: BitSet): void {
    for (let index = 0; index < this.#words.length; index++)
      this.#words[index] = this.#wordAt(index) & other.#wordAt(index);
  }

  /** How many members both sets hold. */
  shared(other: BitSet): number {
    let count = 0;
    for (let index = 0; index < this.#words.length; index++)
      count += BitSet.#bitsIn(this.#wordAt(index) & other.#wordAt(index));
    return count;
  }

  /** The members both sets hold. */
  both(other: BitSet): BitSet {
    return this.without(this.without(other));
  }

  /** The members none of the others hold. */
  without(...others: readonly BitSet[]): BitSet {
    const left = new BitSet(this.#words.length * 32);
    for (let index = 0; index < this.#words.length; index++)
      left.#words[index] = others.reduce((word, other) => word & ~other.#wordAt(index), this.#wordAt(index));
    return left;
  }

  /** `left.without(...others).size` without the set. */
  sizeWithout(...others: readonly BitSet[]): number {
    let count = 0;
    for (let index = 0; index < this.#words.length; index++) {
      let word = this.#wordAt(index);
      for (const other of others) word &= ~other.#wordAt(index);
      count += BitSet.#bitsIn(word);
    }
    return count;
  }

  get size(): number {
    return this.shared(this);
  }

  *[Symbol.iterator](): Generator<number> {
    for (let index = 0; index < this.#words.length; index++)
      for (let word = this.#wordAt(index); word !== 0; word &= word - 1)
        yield index * 32 + (31 - Math.clz32(word & -word));
  }

  #wordAt(index: number): number {
    return this.#words[index] ?? 0;
  }

  static #bitsIn(word: number): number {
    const pairs = word - ((word >>> 1) & 0x55555555);
    const nibbles = (pairs & 0x33333333) + ((pairs >>> 2) & 0x33333333);
    return (((nibbles + (nibbles >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
}
