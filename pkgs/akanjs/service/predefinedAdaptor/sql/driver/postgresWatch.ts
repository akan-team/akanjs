export interface PostgresWatchProps {
  /** How long Postgres may answer nothing at all, not even a login. 0 waits without end. */
  timeoutMs: number;
  /** Logs in on a connection of its own, and says whether Postgres answered, if only to refuse. */
  login: () => Promise<boolean>;
  /** Whether anything sent is still unanswered. */
  waiting: () => boolean;
  onHang: () => void;
  onStep?: () => void;
}

/**
 * Tells a Postgres that hangs from a statement that takes long. Both are silent, so once nothing at all has been
 * answered for a third of `timeoutMs` it logs in anew, and only a login that is not answered either counts as a hang.
 */
export class PostgresWatch {
  //? Counted in steps, not by the clock: a process that was stopped itself has missed answers that are there to read.
  static readonly #steps = 15;
  static readonly #asksAfter = 5;
  readonly #props: PostgresWatchProps;
  #timer: ReturnType<typeof setInterval> | null = null;
  #silent = 0;
  #asking = false;

  constructor(props: PostgresWatchProps) {
    this.#props = props;
  }

  /** A statement was sent. */
  start() {
    if (this.#timer || !this.#props.timeoutMs) return;
    this.#silent = 0;
    this.#timer = setInterval(() => this.#step(), this.#props.timeoutMs / PostgresWatch.#steps);
    this.#timer.unref();
  }

  /** Postgres answered something. */
  heard() {
    this.#silent = 0;
  }

  stop() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  #step() {
    if (!this.#props.waiting()) return this.stop();
    this.#props.onStep?.();
    this.#silent++;
    if (this.#silent >= PostgresWatch.#steps) {
      this.stop();
      this.#props.onHang();
    } else if (this.#silent >= PostgresWatch.#asksAfter && !this.#asking) void this.#ask();
  }

  async #ask() {
    this.#asking = true;
    if (await this.#props.login()) this.heard();
    this.#asking = false;
  }
}
