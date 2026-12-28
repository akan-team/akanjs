import type { SignalContext } from "./signalContext";

/** One call's arguments: what was read off the request, and what the endpoint's parsers made of it. */
export class SignalArgs {
  #raw: unknown[] | null = null;
  #isAssigned = false;
  #parsed: unknown[] | null = null;
  #bodyPending = false;
  #parsedWithoutBody = false;
  #bodyRead: { ms: number; pending: Promise<void> | null } = { ms: 0, pending: null };
  #bodyFailure: unknown = undefined;

  constructor(
    private readonly context: SignalContext,
    private readonly spanned: () => boolean,
  ) {}

  /** All but a deferred body, which `readBody` reads once the caller is admitted. */
  async read() {
    const { context } = this;
    const http = context.transport === "http" ? context.getHttpContext() : null;
    this.#bodyPending = !!http?.defersBody(context.endpointInfo);
    const start = this.spanned() ? performance.now() : 0;
    this.#raw = http
      ? await http.readArgs(context.endpointInfo, { body: !this.#bodyPending })
      : await context.ctx.readArgs(context.endpointInfo);
    if (this.spanned()) context.trace?.recordSpan("argRead", performance.now() - start);
  }

  get bodyPending() {
    return this.#bodyPending;
  }

  //? Read once the account guards admitted the caller, so a refused one costs no upload.
  async readBody() {
    const { context } = this;
    const start = performance.now();
    const reading = context.getHttpContext().readArgs(context.endpointInfo);
    const settled = reading.then(
      () => undefined,
      () => undefined,
    );
    this.#bodyRead = { ms: 0, pending: settled };
    let raw: unknown[];
    try {
      raw = await reading;
    } catch (error) {
      this.#bodyFailure = error;
      throw error;
    } finally {
      this.#bodyRead = { ms: performance.now() - start, pending: null };
      if (this.spanned()) context.trace?.recordSpan("bodyRead", this.#bodyRead.ms);
    }
    this.#raw = raw;
    this.#bodyPending = false;
  }

  /** Has the parsers read what `replacing` answers for the arguments the request carried, unless it answers `null`. */
  async replace(replacing: (raw: unknown[]) => Promise<unknown[] | null>) {
    if (!this.#raw || this.#isAssigned) return;
    const replaced = await replacing(this.#raw);
    if (!replaced) return;
    this.#raw = replaced;
    if (!this.#parsedWithoutBody) this.#parsed = null;
  }

  get bodyRead() {
    return this.#bodyRead;
  }

  isBodyReadFailure(error: unknown) {
    return this.#bodyFailure !== undefined && error === this.#bodyFailure;
  }

  get values(): unknown[] {
    if (this.#parsed) return this.#parsed;
    if (!this.#raw) return [];
    this.#parsed = this.#parse();
    return this.#parsed;
  }

  set values(values: unknown[]) {
    this.#isAssigned = true;
    this.#parsed = values;
    this.#parsedWithoutBody = false;
  }

  parseOnce() {
    const { context } = this;
    const [parsed, raw] = [this.#parsed, this.#raw];
    if (parsed && raw && this.#parsedWithoutBody && !this.#bodyPending) {
      this.#parsedWithoutBody = false;
      context.endpointInfo.args.forEach((arg, idx) => {
        if (arg.type === "body") parsed[idx] = context.ctx.parseArg(arg, raw[idx]);
      });
    }
    this.#parsed ??= this.#parse();
  }

  /** Parsed once more, as a handler can have changed the ones it was given. */
  anew(): unknown[] {
    return this.#isAssigned ? this.values : this.#parse();
  }

  adopt(other: SignalArgs) {
    this.#raw = other.#raw;
    this.#parsed = other.#parsed;
  }

  #parse(): unknown[] {
    const raw = this.#raw;
    if (!raw) return [];
    const { context } = this;
    const start = this.spanned() ? performance.now() : 0;
    const lacksBody = this.#bodyPending;
    const parsed = context.endpointInfo.args.map((arg, idx) =>
      lacksBody && arg.type === "body" ? undefined : context.ctx.parseArg(arg, raw[idx]),
    );
    this.#parsedWithoutBody = lacksBody;
    if (this.spanned()) context.trace?.recordSpan("argParse", performance.now() - start);
    return parsed;
  }
}
