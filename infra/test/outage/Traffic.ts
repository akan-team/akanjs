import type { OutageAnswer, OutageApp } from "./OutageApp";

const api = "/api/outageNote/";

/** What callers ask of the app again and again, each by a name and with a number of its own. */
const calls = {
  ping: (app) => app.ask(`${api}pingOutage`),
  read: (app) => app.list("written"),
  write: (app, n) => app.addNote(`note${n}`, "written"),
  page: (app, n) => app.ask(`/en/shelf/page${n}`),
  cached: (app) => app.ask(`${api}cachedOutage/one`),
  keep: (app, n) => app.ask(`${api}keepNote`, { body: { key: `key${n}`, value: "kept" } }),
  job: (app, n) => app.ask(`${api}queueNote`, { body: { title: `job${n}`, workMs: 10, attempts: 2 } }),
  ready: (app) => app.ask("/_akan/app/ready"),
  health: (app) => app.ask("/_akan/app/health"),
} satisfies Record<string, (app: OutageApp, n: number) => Promise<OutageAnswer>>;

type CallName = keyof typeof calls;

interface SentCall extends OutageAnswer {
  name: CallName;
  n: number;
  at: number;
}

interface Span {
  from?: number;
  to?: number;
}

export class Traffic {
  static readonly #everyMs = 200;
  //? Of all traffic there was, so what one case stored or queued is never taken for what another did.
  static #n = 0;
  readonly #app: OutageApp;
  readonly #sent: SentCall[] = [];
  readonly #senders: Promise<void>[];
  #isOn = true;

  constructor(app: OutageApp, names: CallName[]) {
    this.#app = app;
    this.#senders = names.map(async (name) => await this.#send(name));
  }

  async #send(name: CallName) {
    const open: Promise<unknown>[] = [];
    while (this.#isOn) {
      const n = Traffic.#n++;
      const at = performance.now();
      open.push(calls[name](this.#app, n).then((answer) => this.#sent.push({ ...answer, name, n, at })));
      await Bun.sleep(Traffic.#everyMs);
    }
    await Promise.all(open);
  }

  /** Returns once every call has its answer. */
  async stop() {
    this.#isOn = false;
    await Promise.all(this.#senders);
  }

  of(name: CallName, { from = 0, to = Number.POSITIVE_INFINITY }: Span = {}) {
    return this.#sent.filter((sent) => sent.name === name && sent.at >= from && sent.at < to);
  }

  /** Each kind of answer there was, as `200` or `503 databaseUnreachable`. */
  answers(name: CallName, span?: Span) {
    const told = this.of(name, span).map(({ status, code }) => (code ? `${status} ${code}` : `${status}`));
    return [...new Set(told)].sort();
  }

  slowestMs(name: CallName, span?: Span) {
    return Math.round(Math.max(0, ...this.of(name, span).map(({ ms }) => ms)));
  }

  /** How long after `since` a call was first sent that was served, and none after it was refused. */
  servedAfterMs(name: CallName, since: number) {
    const sent = this.of(name, { from: since }).sort((a, b) => a.at - b.at);
    const refused = sent.findLastIndex(({ status }) => status !== 200);
    const first = sent[refused + 1];
    return first ? Math.round(first.at - since) : Number.POSITIVE_INFINITY;
  }
}
