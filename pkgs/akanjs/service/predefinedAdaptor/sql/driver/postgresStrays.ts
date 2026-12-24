import type { PostgresLine } from "./postgresLine";

/** Why a server process gives no answer though it works on no statement: `mark` stays the same while nothing moves. */
export interface PostgresIdling {
  /** It rests, or is gone, though an answer is owed; or it waits for what it wrote to be saved. */
  why: "lost" | "stalled";
  mark: string;
}

export interface PostgresStraysProps {
  lines: () => PostgresLine[];
  /** Asks Postgres, on a connection of its own, which of `pids` idle; `null` when that cannot be told. */
  idling: (pids: number[]) => Promise<Map<number, PostgresIdling> | null>;
  onLost: (line: PostgresLine) => void;
  /** These waited for all of the hang limit without anything being saved. */
  onStall: (lines: PostgresLine[]) => void;
}

/**
 * Finds a connection whose other end is gone without a word, as when a firewall forgot it, and a Postgres that saves
 * nothing. Both look like a statement that takes long, so Postgres is asked: only a process that idles, unchanged, the
 * second time it is asked about counts.
 */
export class PostgresStrays {
  static readonly #asksEvery = 5;
  //* The steps of the watch that make the hang limit.
  static readonly #stallsAfter = 15;
  readonly #props: PostgresStraysProps;
  #asking = false;

  constructor(props: PostgresStraysProps) {
    this.#props = props;
  }

  step() {
    const lines = this.#props.lines();
    for (const line of lines) line.step();
    if (this.#asking) return;
    const owing = lines.filter(({ pid, silent }) => pid && silent && silent % PostgresStrays.#asksEvery === 0);
    if (owing.length) void this.#ask(owing);
  }

  async #ask(lines: PostgresLine[]) {
    this.#asking = true;
    const asked = lines.map((line) => ({ line, pid: line.pid as number }));
    const idling = await this.#props.idling(asked.map(({ pid }) => pid));
    this.#asking = false;
    if (!idling) return;
    const stalled: PostgresLine[] = [];
    for (const { line, pid } of asked) {
      if (!line.silent || line.pid !== pid) continue;
      const now = idling.get(pid);
      if (!line.stillAt(now?.mark ?? null)) continue;
      if (now?.why === "lost") this.#props.onLost(line);
      else if (line.silent >= PostgresStrays.#stallsAfter) stalled.push(line);
    }
    if (stalled.length) this.#props.onStall(stalled);
  }
}
