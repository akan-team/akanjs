import type { PostgresLine } from "./postgresLine";

/** A server process that is not working on a statement: what it does instead, or that it is gone. */
export type PostgresResting = Map<number, string>;

export interface PostgresStraysProps {
  lines: () => PostgresLine[];
  /** Asks Postgres, on a connection of its own, which of `pids` work on nothing; `null` when that cannot be told. */
  resting: (pids: number[]) => Promise<PostgresResting | null>;
  onLost: (line: PostgresLine) => void;
}

/**
 * Finds a connection whose other end is gone without a word, as when a firewall forgot it. It looks like a statement
 * that takes long, so Postgres is asked: only a connection whose process rests, twice in a row, while its answer is
 * still owed counts as lost.
 */
export class PostgresStrays {
  static readonly #asksEvery = 5;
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
    const resting = await this.#props.resting(asked.map(({ pid }) => pid));
    this.#asking = false;
    if (!resting) return;
    for (const { line, pid } of asked)
      if (line.silent && line.pid === pid && line.stillAt(resting.get(pid) ?? null)) this.#props.onLost(line);
  }
}
