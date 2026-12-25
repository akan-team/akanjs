const classesIn = (texts: ReadonlyMap<string, string>) =>
  new Set([...texts.values()].flatMap((text) => [...text.matchAll(/^export class (\w+)/gm)].map(([, name]) => name)));

/** The models, scalars and enums a change gave another name: the wire holds their fields and values, and no name. */
export class RenamedClasses {
  static readonly none = new RenamedClasses(new Map(), new Map());
  readonly #before: ReadonlySet<string | undefined>;
  readonly #after: ReadonlySet<string | undefined>;

  /** The constant files of both sides. */
  constructor(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) {
    this.#before = classesIn(before);
    this.#after = classesIn(after);
  }

  /** Whether `now` may be the class that was called `was`; both as declared, `[Bill]` for a list. */
  has(was: string, now: string): boolean {
    const [old, next] = [was, now].map((type) => type.replace(/[[\]]/g, "")) as [string, string];
    const isGone = this.#before.has(old) && !this.#after.has(old);
    return isGone && this.#after.has(next) && !this.#before.has(next) && was.replace(old, next) === now;
  }
}
