export interface Result {
  name: string;
  ok: boolean;
  detail?: string;
}

const LIMITS = {
  /** Long enough for a check in a process that is still cold. */
  check: 60_000,
  /** A page whose own thread stands still fires no timer: the host ends its process then, and loads it again. */
  page: 75_000,
};

const KEY = "akan-native.selftest.progress";

/** A check that has begun and not ended, and what it said last that it waits for. */
interface Running {
  name: string;
  at: number;
  step?: string;
}

/** What a page leaves for the one loaded after it. */
interface Progress {
  done: Result[];
  running?: Running;
  /** An earlier page ended in the middle of a check: what it had done is not done again. */
  resumed?: boolean;
}

type HostCall = (method: string, args?: unknown) => Promise<unknown>;

interface Transport {
  send(request: object): Promise<unknown>;
}

/** A check says with `step` what it waits for next, which its failure names if that never comes. */
type Check = (step: (what: string) => void) => unknown;

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

function endedIn({ name, at, step: last }: Running, limit: number): Result {
  const stood = Date.now() - at >= limit;
  const what = stood ? `the page stood still for ${seconds(limit)} and was ended` : "the page's process ended";
  return { name, ok: false, detail: `${what}${last ? `, at: ${last}` : ""}` };
}

/** The native calls that have no answer yet, by name. */
function callsInFlight(transport: Transport | null): Map<object, string> {
  const calls = new Map<object, string>();
  if (transport) {
    const send = transport.send.bind(transport);
    transport.send = (request) => {
      const { plugin, method } = request as { plugin: string; method: string };
      calls.set(request, `${plugin}.${method}`);
      const answered = () => calls.delete(request);
      const answer = send(request);
      answer.then(answered, answered);
      return answer;
    };
  }
  return calls;
}

export async function createChecks(hostCall: HostCall, transport: Transport | null, limits = LIMITS) {
  const left = JSON.parse(localStorage.getItem(KEY) ?? "null") as Progress | null;
  //? The host counts the pages that ended in this run of the app: with none, the record is of an earlier run.
  const { count = 0 } = (left ? await hostCall("gone").catch(() => ({})) : {}) as { count?: number };
  const progress: Progress = { done: [] };
  if (left && count > 0 && (left.running || left.resumed)) {
    progress.done = left.running ? [...left.done, endedIn(left.running, limits.page)] : left.done;
    progress.resumed = true;
  }
  const keep = () => localStorage.setItem(KEY, JSON.stringify(progress));
  keep();
  const earlier = new Map(progress.done.map((result) => [result.name, result]));
  const inFlight = callsInFlight(transport);
  //? Only macOS and Linux can end a page's process. Windows ends one that stands still by itself, and a phone has neither.
  const endPageAfter = (after: number | null) => hostCall("crash", { after }).catch(() => {});

  const run = async (running: Running, fn: Check): Promise<Result> => {
    const { name } = running;
    const step = (what: string) => {
      running.step = what;
      keep();
    };
    const { promise: tooLong, reject } = Promise.withResolvers<never>();
    const limit = setTimeout(() => {
      const waits = [running.step, ...inFlight.values()].filter(Boolean).join(", ");
      reject(new Error(`did not end within ${seconds(limits.check)}${waits ? `, waiting for: ${waits}` : ""}`));
    }, limits.check);
    try {
      const detail = await Promise.race([fn(step), tooLong]);
      return { name, ok: true, detail: detail === undefined ? undefined : String(detail) };
    } catch (error) {
      return { name, ok: false, detail: String((error as Error)?.message ?? error) };
    } finally {
      clearTimeout(limit);
    }
  };

  return {
    results: progress.done,
    /** Whether an earlier page has this check's result: what prepares it is not to be done again either. */
    isDone: (name: string) => earlier.has(name),
    async check(name: string, fn: Check): Promise<void> {
      if (earlier.has(name)) return;
      // `akan-native test` names the check that began last where the app gives no report at all.
      console.info(`selftest: ${name}`);
      const running: Running = { name, at: Date.now() };
      progress.running = running;
      keep();
      inFlight.clear(); // an earlier check's own: one it cancelled never has an answer
      await endPageAfter(limits.page);
      const result = await run(running, fn);
      progress.done.push(result);
      delete progress.running;
      keep();
      const told = { ...result, detail: result.detail?.slice(0, 500) }; // Android's log cuts a line at about 4 KB
      console.info(`AKAN_NATIVE_SELFTEST_CHECK ${JSON.stringify(told)}`);
    },
    async finish(): Promise<void> {
      localStorage.removeItem(KEY);
      await endPageAfter(null);
    },
  };
}
