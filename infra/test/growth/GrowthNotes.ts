import { GitRevision } from "@akanjs/devkit/workspace/gitRevision";

const bytesOf = { bytes: 1, KB: 1024, files: 1 } as const;
type Unit = keyof typeof bytesOf;

interface GrowthNote {
  what: string;
  amount: number;
}

/**
 * The growth a branch says is on purpose, on a line of a commit message: `Grows: server.js by 12 KB: <why>`. Commit
 * messages, since two branches cannot conflict over them, a joined branch brings its lines along, and none is left to
 * clean up once the base has them.
 */
export class GrowthNotes {
  static readonly #line = /^[ \t]*Grows:[ \t]+(\S.*?)[ \t]+by[ \t]+(\d+(?:\.\d+)?)[ \t]*(bytes|KB|files):[ \t]*\S/gm;
  readonly #notes: GrowthNote[];

  constructor(notes: GrowthNote[] = []) {
    this.#notes = notes;
  }

  static parse(messages: string) {
    return new GrowthNotes(
      [...messages.matchAll(GrowthNotes.#line)].map(([, what = "", amount, unit]) => ({
        what,
        amount: Math.ceil(Number(amount) * bytesOf[unit as Unit]),
      })),
    );
  }

  static async since(root: string, sha: string) {
    const messages = await new GitRevision(root).run(["log", "--format=%B", `${sha}..HEAD`]);
    if (messages === null) throw new Error(`git could not list the commits since ${sha}`);
    return GrowthNotes.parse(messages);
  }

  static example(what: string, amount: number, unit: Unit) {
    const shown = unit === "KB" ? Math.ceil(amount / 1024) : amount;
    return `Grows: ${what} by ${shown} ${unit}: <why>`;
  }

  /** What the lines naming any of these add up to. */
  allowed(...names: string[]) {
    return this.#notes.filter(({ what }) => names.includes(what)).reduce((sum, { amount }) => sum + amount, 0);
  }
}
