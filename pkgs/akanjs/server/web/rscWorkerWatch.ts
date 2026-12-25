import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { ChildProcess } from "../lifecycle/childProcess";
import { isDevBuild } from "../routing/devBuild";
import { envPositiveNumber, isEnvOff } from "../serverEnv";
import type { RscHostRequests } from "./rscHostRequests";
import type { RscProcess, RscWorkerProcess } from "./rscWorkerProcess";

interface RscUnansweredPing {
  proc: RscProcess;
  /** What the worker was busy with when it was asked, by request id: the one it hangs on is among them. */
  given: ReadonlyMap<string, string>;
  waited: number;
}

//* Replaces a worker whose thread a page's code never gives back: it reads neither a cancel nor a stop.
export class RscWorkerWatch {
  //? A first render held the thread for 0.8 s at most on a busy laptop; a tenth of a core makes that some ten times longer.
  static readonly #defaultHungSeconds = 60;
  static readonly #checks = 12;
  static readonly #namedAtMost = 10;
  //? A longer timer overflows 32 bits and fires at once.
  static readonly #maxTimerMs = 2 ** 31 - 1;
  readonly #hungSeconds: number;
  readonly #timer: ReturnType<typeof setInterval> | null = null;
  readonly #sent = new Map<string, string>();
  #ping: RscUnansweredPing | null = null;
  readonly #worker: RscWorkerProcess;
  readonly #requests: RscHostRequests;
  readonly #logger: Logger;

  constructor(worker: RscWorkerProcess, requests: RscHostRequests, logger: Logger) {
    this.#worker = worker;
    this.#requests = requests;
    this.#logger = logger;
    this.#hungSeconds = envPositiveNumber("AKAN_RSC_WORKER_HUNG_SECONDS") ?? RscWorkerWatch.#defaultHungSeconds;
    //? Under `akan start` a debugger may hold the worker at a breakpoint.
    if (isDevBuild() || isEnvOff("AKAN_RSC_WORKER_HUNG_SECONDS")) return;
    requests.onSent = (requestId, name) => this.#sent.set(requestId, name);
    //? Ahead of the request: messages are read in order, so what follows a ping without an answer was never begun.
    requests.onSending = (proc) => {
      if (this.#ping?.proc !== proc) this.#ask(proc);
    };
    const everyMs = Math.min((this.#hungSeconds * 1_000) / RscWorkerWatch.#checks, RscWorkerWatch.#maxTimerMs);
    this.#timer = setInterval(() => this.#check(), everyMs);
    this.#timer.unref?.();
  }

  onAlive(): void {
    this.#ping = null;
    for (const requestId of this.#sent.keys()) if (!this.#requests.holderOf(requestId)) this.#sent.delete(requestId);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
  }

  //? Counts its own turns, never the time: after a sleep or a pause of this process one turn has passed, not hours.
  #check(): void {
    const { proc, status } = this.#worker;
    if (status !== "ready") {
      this.#ping = null;
      return;
    }
    if (this.#ping?.proc !== proc) {
      this.#ask(proc);
      return;
    }
    this.#ping.waited += 1;
    //? More than, not as many as: a ping sent ahead of a request goes out between two turns.
    if (this.#ping.waited > RscWorkerWatch.#checks) this.#replace(this.#ping);
  }

  #ask(proc: RscProcess): void {
    try {
      proc.send({ type: "liveness" });
    } catch {
      // The worker is gone; its exit brings the next one up.
      return;
    }
    const given = [...this.#sent].filter(([requestId]) => (this.#requests.holderOf(requestId) ?? proc) === proc);
    this.#ping = { proc, given: new Map(given), waited: 0 };
  }

  #replace({ proc, given }: RscUnansweredPing): void {
    this.#ping = null;
    const named = [...given.values()].slice(0, RscWorkerWatch.#namedAtMost).join(", ");
    const others =
      given.size > RscWorkerWatch.#namedAtMost ? ` and ${given.size - RscWorkerWatch.#namedAtMost} more` : "";
    this.#logger.error(
      `[rsc] worker pid=${proc.pid} has answered nothing for ${this.#hungSeconds}s, so it is replaced; it was rendering ${named || "nothing"}${others}`,
    );
    this.#worker.status = "restarting";
    //? Not `rscWorkerStopped`, after which a page is drawn again: the next worker would hang on the same one, also for
    //? those who asked for that path later. Another id is another path: failing a whole route would cost its healthy pages.
    const suspects = new Set(given.values());
    const isSuspect = (requestId: string) =>
      this.#requests.holderOf(requestId) === proc && suspects.has(this.#sent.get(requestId) ?? "");
    this.#requests.failRequests(
      new AkanError(
        "rscWorkerFailed",
        `rsc worker answered nothing for ${this.#hungSeconds}s while it had this request`,
      ),
      isSuspect,
    );
    this.#sent.clear();
    ChildProcess.forceKill(proc);
  }
}
