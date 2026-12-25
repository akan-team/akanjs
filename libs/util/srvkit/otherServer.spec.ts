import { AsyncLocalStorage } from "node:async_hooks";
import type { Cls } from "akanjs/base";
import { KeyedQueue } from "akanjs/common";
import type { Service } from "akanjs/service";

export class Chance {
  #state: number;
  constructor(seed: number) {
    this.#state = seed;
  }
  next() {
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  }
  of<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)] as T;
  }
}

export type Outcome = "saved" | "refused" | "unknown";

type Statement = { [method: string]: (...args: unknown[]) => Promise<unknown> };

interface Meeting {
  table: string;
  isMet: boolean;
  isBeforeTurn: boolean;
  slowTurnNum: number;
  reached: PromiseWithResolvers<void>;
  stood: PromiseWithResolvers<void>;
}
interface Run {
  stepsLeft: number;
  meeting?: Meeting;
  isSlow?: boolean;
}
interface Database {
  getConnection: () => { prepare: (sql: string) => object };
  transaction: (work: () => unknown) => Promise<unknown>;
}

//* A deploy keeps the leaving server beside the new one on one database and one cache, each with a memory of its own, and ends the leaving one wherever it stands.
export class OtherServer {
  static readonly slowestMs = 3; // calls that all end at once never meet
  readonly #run = new AsyncLocalStorage<Run>();
  readonly #twinOf = new Map<object, object>();
  readonly #restoreList: (() => void)[] = [];
  readonly #ownKinds: Cls[];

  constructor(service: Service, chance: Chance, ownKinds: Cls[] = []) {
    this.#ownKinds = [Map, Set, KeyedQueue, ...ownKinds];
    const { __database } = service as unknown as { __database: Database };
    this.#watchTransactions(__database);
    const proto = Object.getPrototypeOf(__database.getConnection().prepare("SELECT 1")) as Statement;
    const run = this.#run;
    const step = () => {
      const mine = run.getStore();
      if (mine && mine.stepsLeft-- <= 0) throw new Error("the server stopped");
    };
    for (const method of ["get", "all", "run"]) {
      const real = proto[method];
      if (!real) continue;
      this.#restoreList.push(() => (proto[method] = real));
      proto[method] = async function (this: unknown, ...args: unknown[]) {
        step();
        await OtherServer.#meetAt((this as { sql: string }).sql, run.getStore());
        await Bun.sleep(OtherServer.slowestMs * chance.next());
        const result = await real.apply(this, args);
        step();
        return result;
      };
    }
  }

  #watchTransactions(database: Database) {
    const real = database.transaction;
    this.#restoreList.push(() => (database.transaction = real));
    database.transaction = async (work) => {
      const { meeting, isSlow } = this.#run.getStore() ?? {};
      if (!meeting) return await real.call(database, work);
      if (!isSlow) {
        if (meeting.slowTurnNum) meeting.stood.resolve();
        return await real.call(database, work);
      }
      if (meeting.isBeforeTurn) await OtherServer.#stand(meeting);
      return await real.call(database, async () => {
        meeting.slowTurnNum += 1;
        try {
          return await work();
        } finally {
          meeting.slowTurnNum -= 1;
        }
      });
    };
  }

  static async #meetAt(sql: string, { meeting, isSlow }: Partial<Run> = {}) {
    if (!meeting || !/^\s*(?:INSERT|UPDATE|DELETE)/i.test(sql)) return;
    if (!isSlow) {
      if (meeting.slowTurnNum) meeting.stood.resolve();
      return;
    }
    if (sql.includes(`"${meeting.table}"`)) await OtherServer.#stand(meeting);
  }

  static async #stand(meeting: Meeting) {
    if (meeting.isMet) return;
    meeting.isMet = true;
    meeting.reached.resolve();
    await meeting.stood.promise;
  }

  //* The first has read its row and stands before writing it, while the second does all it can: to its end, or to where it waits for the first.
  //* A bulk write opens a turn of its own, in which it reads nothing: `isBeforeTurn` stands the first before that.
  async meet(
    table: string,
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
    { isBeforeTurn = false } = {},
  ) {
    const [reached, stood] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const meeting: Meeting = { table, isMet: false, isBeforeTurn, slowTurnNum: 0, reached, stood };
    const running = this.#run.run({ stepsLeft: 100_000, meeting, isSlow: true }, first);
    const slow = running.then(...OtherServer.#outcome);
    await Promise.race([reached.promise, slow]);
    if (!meeting.isMet) {
      await running;
      throw new Error(`the first writer ended without writing "${table}"`);
    }
    const quick = this.#run.run({ stepsLeft: 100_000, meeting }, second).then(...OtherServer.#outcome);
    void quick.then(() => stood.resolve());
    return await Promise.all([slow, quick]);
  }

  static readonly #outcome = [(): Outcome => "saved", (): Outcome => "refused"] as const;

  restore() {
    for (const restore of this.#restoreList) restore();
  }

  //* The same service as the other server holds it: its queues, maps and sets are its own, and so are those of every service it calls.
  twin<T extends object>(service: T): T {
    const made = this.#twinOf.get(service);
    if (made) return made as T;
    const twin = Object.create(service) as T;
    this.#twinOf.set(service, twin);
    for (const [key, { value }] of Object.entries(Object.getOwnPropertyDescriptors(service))) {
      const own = this.#ownOf(value);
      if (own !== value) Object.defineProperty(twin, key, { value: own, writable: true, configurable: true });
    }
    return twin;
  }

  #ownOf(value: unknown) {
    if (typeof value !== "object" || value === null) return value;
    const kind = this.#ownKinds.find((one) => value.constructor === one);
    if (kind) return Reflect.construct(kind, []) as object;
    const { type } = (value.constructor ?? {}) as { type?: string };
    return type === "database" || type === "plain" ? this.twin(value) : value;
  }

  //* What the caller was told: a server that stopped, or an answer that was lost on its way, tells nothing.
  async told(work: () => Promise<unknown>, { stepsLeft = 100_000, isAnswerLost = false } = {}): Promise<Outcome> {
    return await this.#run.run({ stepsLeft }, work).then(
      () => (isAnswerLost ? "unknown" : "saved"),
      (error: Error) => (error.message.includes("the server stopped") ? "unknown" : "refused"),
    );
  }
}
