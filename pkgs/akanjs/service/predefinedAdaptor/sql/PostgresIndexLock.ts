import { PostgresFailure } from "./driver/postgresFailure";
import type { PostgresPool } from "./driver/postgresPool";
import { type OwnConnection, type PostgresSend, PostgresTransaction } from "./PostgresTransaction";
import { type IndexWorker, PostgresWaits } from "./PostgresWaits";

type IndexWork = (send: PostgresSend) => Promise<void>;

/** `gaveWay`: Postgres ended the work, or this did, for one that waited for it. `starved`: no second connection came. */
type Outcome = "done" | "held" | "gaveWay" | "starved";

export interface PostgresIndexLockProps {
  pool: () => PostgresPool;
  warn: (text: string) => void;
}

/** How to look after the work under a lock: over a connection of its own, or `within` the transaction of the lock. */
interface Looks {
  ask: PostgresSend;
  within?: PostgresSend;
  wait: Wait;
}

/** `starve`: Postgres does not get to see the work. */
interface Watch extends Looks {
  worker: IndexWorker;
  starve?: () => void;
}

/** What is waited for: since when, when that was last told, and since when the lock's holder does nothing. */
interface Wait {
  name: string;
  /** SQL expressions for the keys of the locks, which are taken all or none. */
  locks: string[];
  since: number;
  lookedAt: number;
  toldAt: number;
  idleSince: number;
}

/** Lets one process at a time work on an index. No wait is without an end or without a word. */
export class PostgresIndexLock {
  static readonly #retryMs = { least: 50, most: 250 };
  static readonly #deadlocksAtMost = 5;
  static readonly times = {
    //? Several times within Postgres's `deadlock_timeout` of a second, so that this one gives way before a server of
    //? 4.0.0, which waits inside Postgres, is ended there.
    look: 200,
    tell: 10_000,
    tellAgain: 60_000,
    starved: 2_000,
    abandoned: 30_000,
    unseen: 2_000,
    unanswered: 500,
    within: 5_000,
    givingBack: 10_000,
  };
  readonly #props: PostgresIndexLockProps;
  //? Behind a pooler the work takes two of the connections all servers share, 20 as PgBouncer comes. At 0 the pooler
  //? had one to give and no second, so the work and its lock go over that one.
  #abreast = 2;
  /** How many of those have their lock and want a connection to work with, or have it. */
  #holding = 0;
  #working = 0;
  readonly #turns: (() => void)[] = [];

  constructor(props: PostgresIndexLockProps) {
    this.#props = props;
  }

  /** Runs `work` for the index `name` on one connection while no other process holds any of `keys`, unless it is needless by then. */
  async hold(name: string, keys: string[], work: IndexWork, isNeedless = async () => false) {
    const pool = this.#props.pool();
    const holder = pool.pooled ? pool.lone() : null;
    const locks = keys.map((key) => `hashtext(current_schema() || '${key.replaceAll("'", "''")}')`);
    const since = performance.now();
    const wait: Wait = { name, locks, since, lookedAt: since, toldAt: 0, idleSince: 0 };
    const { least, most } = PostgresIndexLock.#retryMs;
    try {
      //? Asked for again rather than waited for: a statement that waits keeps its snapshot, and the holder's
      //? `CREATE INDEX CONCURRENTLY` waits for that. Postgres ends one of the two as a deadlock, or neither when a
      //? pooled transaction holds the lock, which waits for nothing Postgres knows of.
      for (let pause = least, deadlocks = 0; ; pause = Math.min(pause * 2, most)) {
        try {
          const outcome = await (holder
            ? this.#inTurn(async () => await this.#pooled(pool, holder, wait, work))
            : this.#within(pool, wait, work));
          if (outcome === "done" || (outcome === "held" && (await isNeedless()))) return;
          await Bun.sleep(pause * (0.5 + Math.random()));
        } catch (error) {
          //? A server of 4.0.0 does wait inside Postgres, and gets the lock now that this one has let it go.
          if (!PostgresFailure.isDeadlock(error) || ++deadlocks === PostgresIndexLock.#deadlocksAtMost) throw error;
        }
      }
    } finally {
      await holder?.end();
    }
  }

  async #pooled(pool: PostgresPool, holder: PostgresPool, wait: Wait, work: IndexWork): Promise<Outcome> {
    return await (this.#abreast ? this.#beside(pool, holder, wait, work) : this.#within(pool, wait, work));
  }

  //? Behind a pooler this is what 4.0.0 does, for which one connection is enough: the lock is a session's, on whatever
  //? connection it was taken.
  async #within(pool: PostgresPool, wait: Wait, work: IndexWork): Promise<Outcome> {
    return await PostgresTransaction.onOne(pool, async (send, connection) => {
      const holder = await PostgresWaits.takeForSession(send, wait.locks);
      if (!holder) return await this.#lookAtHolder(send, wait, pool.pooled);
      const watcher = pool.lone();
      const ask: PostgresSend = async (text) => await watcher.run(async (sql) => [...(await sql.unsafe(text))]);
      //? The giving back too: it asks for more connections than the pooler has, and would be taken for its lack of them.
      return await pool.patiently(async () => {
        try {
          const run = async (marking: (send: PostgresSend) => PostgresSend) => await work(marking(send));
          return await this.#watched({ worker: this.#workerUnder(holder, { isBound: false }), ask, wait }, run);
        } finally {
          await watcher.end({ atOnce: true });
          if (!connection.isCut()) await this.#giveBack(pool, { send, connection }, wait, holder);
        }
      });
    });
  }

  async #giveBack(
    pool: PostgresPool,
    { send, connection }: { send: PostgresSend; connection: OwnConnection },
    { name, locks }: Wait,
    holder: number,
  ) {
    const { givingBack, abandoned } = PostgresIndexLock.times;
    const until = performance.now() + givingBack;
    const giving = PostgresWaits.giveBack(send, locks, holder).catch((error: unknown) => {
      if (!connection.isCut()) throw error;
      return false;
    });
    const { promise: late, resolve: isLate } = Promise.withResolvers<"late">();
    const timer = setTimeout(() => isLate("late"), givingBack);
    const given = await Promise.race([giving, late]).finally(() => clearTimeout(timer));
    //? The statement still waits in the pooler, and would hold up whatever is sent after it.
    if (given === "late") connection.letGo();
    //? The work is done by now. A session of its own takes its locks with it, and a pooler's has them still.
    if (given === true || !pool.pooled) return;
    if (given === false && (await this.#giveBackBeside(pool, locks, holder, until))) return;
    this.#props.warn(
      `The lock of index ${name} could not be given back in ${givingBack / 1000} s, as the pooler's connections to Postgres were busy. It may stay on one of them until a server that wants it has found it unused for ${abandoned / 1000} s`,
    );
  }

  //? A pooler cannot be asked for the connection that has the lock. The more are taken at once, the sooner it is one of
  //? them. If it is busy for long, the lock stays there until a server that wants it finds it unused.
  async #giveBackBeside(pool: PostgresPool, locks: string[], holder: number, until: number) {
    const left = (atMost: number) => Math.min(atMost, until - performance.now());
    for (let atOnce = 2; left(1_000) > 0; atOnce *= 2) {
      const pools = Array.from({ length: atOnce }, () => pool.lone());
      const round = { isLast: false };
      const giving = pools.map(async (one) => {
        const given = PostgresTransaction.onOne(one, async (send) => await PostgresWaits.giveBack(send, locks, holder));
        //? A pooler that is gone took its connections to Postgres with it.
        if (await given.catch((error: { cause?: unknown }) => PostgresFailure.isAway(error.cause))) round.isLast = true;
      });
      await Promise.race([Promise.all(giving), Bun.sleep(left(1_000))]);
      //? One is enough, whatever the others wait for: asked again, that connection may have the lock of another server.
      const { isLast } = round;
      await Promise.all(pools.map(async (one) => await one.end({ atOnce: true })));
      if (isLast) return true;
      if (atOnce < 16) continue;
      //? Each round keeps every connection of the pooler for a moment, which others wait for.
      await Bun.sleep(left(PostgresIndexLock.#retryMs.most));
      atOnce = 4;
    }
    return false;
  }

  //? A pooler gives each statement any connection to Postgres, so a session's lock would stay on one nobody has. A
  //? transaction keeps its own. Sent without parameters, as one with them keeps its snapshot until the next statement
  //? and `CREATE INDEX CONCURRENTLY` waits for it.
  async #beside(pool: PostgresPool, holder: PostgresPool, wait: Wait, work: IndexWork): Promise<Outcome> {
    let outcome: Outcome | undefined;
    const noteBuilt = () => {
      outcome = "done";
    };
    const holding = PostgresTransaction.run(holder, { afterCommit: [] }, async (transaction) => {
      const held: PostgresSend = async (text) => [...(await transaction.unsafe(text))];
      //? A statement that fails would end the transaction, and with it the lock.
      const within: PostgresSend = async (text) => {
        await held("SAVEPOINT look");
        try {
          return await held(text);
        } catch (error) {
          await held("ROLLBACK TO look");
          throw error;
        } finally {
          await held("RELEASE look");
        }
      };
      const pid = await PostgresWaits.takeForTransaction(held, wait.locks);
      if (!pid) return await this.#lookAtHolder(within, wait, true);
      const watcher = pool.lone();
      const ask: PostgresSend = async (text) => {
        const rows = await watcher.run(async (sql) => [...(await sql.unsafe(text))]);
        //? Postgres may end a transaction for being idle (idle_in_transaction_session_timeout).
        await held("SAVEPOINT awake; RELEASE awake");
        return rows;
      };
      try {
        outcome = await pool.patiently(
          async () => await this.#overAnother(pool, pid, { ask, within, wait, noteBuilt }, work),
        );
        return outcome;
      } finally {
        await watcher.end({ atOnce: true });
      }
    });
    return await holding.catch((error: unknown) => {
      //? The work went over another connection. What ended with this one is its lock alone.
      if (outcome) return outcome;
      throw error;
    });
  }

  /** Works over a second connection, and lets the lock go without one: those it waits for may wait for this lock. */
  async #overAnother(
    pool: PostgresPool,
    holder: number,
    { noteBuilt, ...looks }: Looks & { noteBuilt: () => void },
    work: IndexWork,
  ): Promise<Outcome> {
    const abreast = this.#abreast;
    const builder = pool.lone();
    const { promise: starved, resolve: starve } = Promise.withResolvers<"starved">();
    this.#holding++;
    const working = this.#watched(
      { ...looks, worker: this.#workerUnder(holder, { isBound: true }), starve: () => starve("starved") },
      async (marking) =>
        await PostgresTransaction.onOne(builder, async (send) => {
          await work(marking(send));
          noteBuilt();
        }),
    );
    try {
      const outcome = await Promise.race([working, starved]);
      if (outcome !== "starved") return outcome;
    } finally {
      this.#holding--;
      //? What still waits in the pooler would run without the lock.
      await builder.end({ atOnce: true });
      void working.catch(() => undefined);
    }
    if (this.#abreast === abreast) this.#stepDown(looks.wait);
    return "starved";
  }

  #stepDown({ name }: Wait) {
    this.#abreast = this.#holding ? 1 : 0;
    const lack = `in ${PostgresIndexLock.times.starved / 1000} s, so this server builds`;
    this.#props.warn(
      this.#abreast
        ? `The pooler had no connection to Postgres left for index ${name} ${lack} one index after the other from here on. More of them (default_pool_size of PgBouncer) shorten the start`
        : `The pooler had no second connection to Postgres for index ${name} ${lack} its indexes over one from here on. If there is no other, everything else waits while an index is built. More of them (default_pool_size of PgBouncer) avoid that`,
    );
  }

  async #inTurn<T>(work: () => Promise<T>): Promise<T> {
    while (this.#working >= (this.#abreast || 1)) await new Promise<void>((resolve) => this.#turns.push(resolve));
    this.#working++;
    try {
      return await work();
    } finally {
      this.#working--;
      this.#turns.shift()?.();
    }
  }

  #workerUnder(holder: number, { isBound }: { isBound: boolean }): IndexWorker {
    return { holder, id: crypto.randomUUID().slice(0, 8), isBound };
  }

  /** Runs what works on the index under the lock, each statement named as such by `marking`. */
  async #watched(
    watch: Watch,
    run: (marking: (send: PostgresSend) => PostgresSend) => Promise<void>,
  ): Promise<Outcome> {
    const { promise: over, resolve: end } = Promise.withResolvers<"over">();
    const state = { gaveWay: false, sentAt: performance.now() };
    const watching = this.#watch(watch, state, over);
    try {
      await run((send) => async (text, params) => {
        state.sentAt = performance.now();
        const answer = await send(PostgresWaits.marked(text, watch.worker), params);
        state.sentAt = 0;
        return answer;
      });
      return "done";
    } catch (error) {
      if (state.gaveWay && PostgresFailure.isCanceled(error)) return "gaveWay";
      throw error;
    } finally {
      end("over");
      await watching;
    }
  }

  async #watch(watch: Watch, state: { gaveWay: boolean; sentAt: number }, over: Promise<"over">) {
    const { worker, wait, starve } = watch;
    const look = this.#looking(watch);
    for (let heldUpSince = 0; ;) {
      if ((await Promise.race([over, Bun.sleep(PostgresIndexLock.times.look)])) === "over") return;
      const sentAt = state.sentAt;
      const { waits, send } = await look();
      if (!waits) continue;
      //? Sent long ago and unknown to Postgres: it waits in the pooler.
      const isUnseen = !waits.first.length && !!sentAt && sentAt === state.sentAt;
      if (starve && isUnseen && performance.now() - sentAt > PostgresIndexLock.times.starved) return starve();
      if (waits.isCircle) {
        if (!state.gaveWay) this.#tellGivingWay(wait, waits);
        state.gaveWay = true;
        await PostgresWaits.cancel(send, worker).catch(() => undefined);
      }
      if (!waits.isHeldUp) heldUpSince = 0;
      else if (!waits.isCircle) this.#tell(wait, (heldUpSince ||= performance.now()), waits.told);
    }
  }

  //? A build notes who reads at a certain moment and waits for their transactions to end. If that is the transaction
  //? of its own lock, it waits for itself. So that one is asked only while the pooler has no other connection, and
  //? seldom once the build runs.
  #looking({ worker, ask, within, wait }: Watch) {
    const over = async (send: PostgresSend) => ({
      waits: await PostgresWaits.ofWorker(send, worker, wait.locks).catch(() => null),
      send,
    });
    let asked: ReturnType<typeof over> | null = null;
    let withinFrom = 0;
    return async () => {
      asked ??= over(ask);
      const answer = await Promise.race([asked, Bun.sleep(PostgresIndexLock.times.unanswered).then(() => null)]);
      if (answer) asked = null;
      if (answer) return answer;
      if (!within || performance.now() < withinFrom) return { waits: null, send: ask };
      const seen = await over(within);
      if (seen.waits?.first.length) withinFrom = performance.now() + PostgresIndexLock.times.within;
      return seen;
    };
  }

  #tellGivingWay({ name }: Wait, { isWanted, isOwnLock }: PostgresWaits) {
    if (isWanted || !isOwnLock)
      return this.#props.warn(
        `Index ${name} gives way to a server that waits for it and that its build has to wait for; it is built after that one`,
      );
    this.#abreast = 0;
    this.#props.warn(
      `Index ${name} is begun again, over one connection of the pooler: with too few of them (default_pool_size of PgBouncer) its build came to wait for its own lock`,
    );
  }

  async #lookAtHolder(ask: PostgresSend, wait: Wait, isPooled = false): Promise<Outcome> {
    const now = performance.now();
    const unseen = now - wait.lookedAt;
    if (unseen < PostgresIndexLock.times.look) return "held";
    //? Over the only connection of a pooler nothing is seen while an index is built on it.
    if (unseen > PostgresIndexLock.times.unseen) wait.idleSince = 0;
    wait.lookedAt = now;
    const waits = await PostgresWaits.ofLocks(ask, wait.locks).catch(() => null);
    if (!waits?.first.length) return "held";
    if (waits.isIndexing) wait.idleSince = 0;
    else if (waits.idle.length) wait.idleSince ||= now;
    this.#tell(wait, wait.since, waits.told);
    if (isPooled && wait.idleSince && now - wait.idleSince >= PostgresIndexLock.times.abandoned)
      for (const holder of waits.idle) await this.#release(ask, wait, holder);
    return "held";
  }

  //? A server of 4.0.0 takes the lock for a session. Behind a pooler it gives it back on whatever connection it gets
  //? then, and the one that has the lock keeps it for as long as the pooler keeps that connection. So does the lock of
  //? a server that was killed while it worked over one connection.
  async #release(ask: PostgresSend, wait: Wait, holder: number) {
    if (!(await PostgresWaits.dismiss(ask, holder).catch(() => false))) return;
    wait.idleSince = 0;
    this.#props.warn(
      `Process ${holder} of Postgres held the lock of index ${wait.name} and no process worked on an index: a server that is gone, or one of an earlier version, left it there. It was freed`,
    );
  }

  #tell(wait: Wait, since: number, whom: string) {
    const now = performance.now();
    const { tell, tellAgain } = PostgresIndexLock.times;
    if (now - since < tell || (wait.toldAt && now - wait.toldAt < tellAgain)) return;
    wait.toldAt = now;
    this.#props.warn(
      `Index ${wait.name} has waited ${Math.round((now - since) / 1000)} s for ${whom}; the start goes on once that is over`,
    );
  }
}
