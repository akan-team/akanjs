import { type HealthKind, healthKinds, type HealthPlace } from "./HealthScan";

interface HealthEntry {
  count: number;
  why?: string;
}

type HealthEntries = Map<string, Map<HealthKind, HealthEntry>>;

export interface HealthTotal {
  package: string;
  kind: HealthKind;
  count: number;
  recorded: number;
}

export interface HealthFile {
  file: string;
  kind: HealthKind;
  recorded: number;
  places: HealthPlace[];
}

interface HealthRewrite {
  /** Records the numbers that rose too, with this reason. */
  why?: string;
  /** Drops the paths that nothing stands under. */
  tidy?: boolean;
}

/**
 * What each file held of the health numbers when it was last recorded. A package may hold as much as its files are
 * recorded for, so a cast that moves between two of them passes once the record has followed it.
 */
export class HealthRecord {
  //? Git lets two branches change this file at once as long as an unchanged line stands between their edits. The path
  //? is that line, so it stays when the last count under it goes.
  static readonly #header = [
    "# Written by `bun run health`, which lowers a count and raises one only when told why (pkgs/akanjs/CONTRIBUTING.md).",
    "# A path with nothing under it holds none any more: it stays so that two branches can edit its neighbours.",
  ];
  static readonly #package = /^(?:pkgs\/@[^/]+\/[^/]+|(?:pkgs|libs|apps)\/[^/]+|[^/]+)/;
  static readonly #count = /^ {2}(\w+) (\d+)(?: -- (.+))?$/;
  readonly #entries: HealthEntries;

  constructor(entries: HealthEntries = new Map()) {
    this.#entries = entries;
  }

  static parse(text: string) {
    const entries: HealthEntries = new Map();
    let kinds: Map<HealthKind, HealthEntry> | undefined;
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!line || line.startsWith("#")) continue;
      if (/^[\w@]/.test(line)) {
        kinds = entries.get(line) ?? new Map();
        entries.set(line, kinds);
        continue;
      }
      const [, name, count, why] = HealthRecord.#count.exec(line) ?? [];
      const kind = healthKinds.find((each) => each === name);
      if (!kind || !kinds)
        throw new Error(
          `Line ${index + 1} of the health record is neither a path nor a count: ${line}\nAfter a merge conflict, keep the higher count of the two and run \`bun run health\`.`,
        );
      kinds.set(kind, { count: Number(count), why });
    }
    return new HealthRecord(entries);
  }

  toString() {
    const lines = [...this.#entries]
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .flatMap(([file, kinds]) => [
        file,
        ...healthKinds.flatMap((kind) => {
          const { count = 0, why } = kinds.get(kind) ?? {};
          return count ? [`  ${kind} ${count}${why ? ` -- ${why}` : ""}`] : [];
        }),
      ]);
    return `${[...HealthRecord.#header, ...lines].join("\n")}\n`;
  }

  totals(places: HealthPlace[]): HealthTotal[] {
    const totals = new Map<string, HealthTotal>();
    for (const { file, kind, recorded, places: held } of this.#filesOf(places)) {
      const name = HealthRecord.#packageOf(file);
      const total = totals.get(`${name} ${kind}`) ?? { package: name, kind, count: 0, recorded: 0 };
      total.count += held.length;
      total.recorded += recorded;
      totals.set(`${name} ${kind}`, total);
    }
    return [...totals.values()];
  }

  /** The files that hold more than they are recorded for, in a package that holds more than its files are. */
  risen(places: HealthPlace[]): HealthFile[] {
    const risen = this.#risenTotals(places);
    return this.#filesOf(places).filter(
      ({ file, kind, recorded, places: held }) =>
        held.length > recorded && risen.has(`${HealthRecord.#packageOf(file)} ${kind}`),
    );
  }

  /** The files this record is behind on in a package within its numbers, which `rewritten` brings up to date. */
  behind(places: HealthPlace[]): HealthFile[] {
    const risen = this.#risenTotals(places);
    return this.#filesOf(places).filter(
      ({ file, kind, recorded, places: held }) =>
        held.length !== recorded && !risen.has(`${HealthRecord.#packageOf(file)} ${kind}`),
    );
  }

  rewritten(places: HealthPlace[], { why, tidy }: HealthRewrite = {}): HealthRecord {
    const next: HealthEntries = new Map([...this.#entries].map(([file, kinds]) => [file, new Map(kinds)]));
    const changed = why ? [...this.behind(places), ...this.risen(places)] : this.behind(places);
    for (const { file, kind, recorded, places: held } of changed) {
      const kinds = next.get(file) ?? new Map<HealthKind, HealthEntry>();
      const reason = why && held.length > recorded ? why : kinds.get(kind)?.why;
      kinds.set(kind, { count: held.length, why: reason });
      next.set(file, kinds);
    }
    if (tidy) for (const [file, kinds] of next) if (![...kinds.values()].some(({ count }) => count)) next.delete(file);
    return new HealthRecord(next);
  }

  #risenTotals(places: HealthPlace[]) {
    return new Set(
      this.totals(places)
        .filter(({ count, recorded }) => count > recorded)
        .map((total) => `${total.package} ${total.kind}`),
    );
  }

  #filesOf(places: HealthPlace[]): HealthFile[] {
    const files = new Map<string, HealthFile>();
    for (const [file, kinds] of this.#entries)
      for (const [kind, { count }] of kinds) files.set(`${file} ${kind}`, { file, kind, recorded: count, places: [] });
    for (const place of places) {
      const key = `${place.file} ${place.kind}`;
      const held = files.get(key) ?? { file: place.file, kind: place.kind, recorded: 0, places: [] };
      held.places.push(place);
      files.set(key, held);
    }
    return [...files.values()];
  }

  static #packageOf(file: string) {
    return HealthRecord.#package.exec(file)?.[0] ?? file;
  }
}
