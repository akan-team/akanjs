import os from "node:os";
import { addressBlockOf, normalizeIpAddress } from "akanjs/common";
import { FetchCap } from "../lifecycle/fetchCap";
import { MemoryLimit } from "../memoryLimit";

export type OpenRequestAdmission = (() => void) | "limit" | "address";

export interface OpenRequestCaller {
  /** The caller as the forwarding rules resolve it; `null` when nothing names one, which is then never counted. */
  client: string | null;
  /** The socket's own other end. */
  peer: string | undefined;
  /** The id this request is under way by. */
  traceId: string;
  /** The id of the request a replica made it for, as `OwnCall` shows; `null` for any other caller's. */
  madeFor: string | null;
}

export interface OpenRequestTurn {
  admission: Promise<OpenRequestAdmission>;
  /** Gives the place back, or the wait for it up. */
  leave: () => void;
}

interface Waiter {
  caller: OpenRequestCaller;
  size: number;
  admitted: (release: () => void) => void;
}

interface OpenRequestLimits {
  limit: number;
  /** What was asked for, where Bun's own cap leaves less. */
  wanted?: number;
  /** What the memory is good for, where more was asked for. */
  fitting?: number;
  /** The places for long answers. */
  sending?: number;
  /** Bounds those that wait for a place. */
  seats?: OpenRequests;
  /** A fixed number for each address; `null` counts none, and `share` gives it what is still free. */
  perAddress: number | null | "share";
}

//? What the gateway has under way is bounded here and answered at once past it: left to Bun's own cap, a request waits
//? without a word, and pages that hold every place wait for good for the calls they make themselves.
export class OpenRequests {
  static readonly limitKey = "AKAN_MAX_OPEN_REQUESTS";
  static readonly perAddressKey = "AKAN_MAX_OPEN_REQUESTS_PER_IP";
  static readonly #openBytes = 512 * 1024;
  //? Measured on Linux with Bun 1.5, for a download its caller stops reading: up to 1.5 MB here, which waiting for a
  //? place it takes 0.6 to 0.9 of, and up to 2.5 MB in the kernel's send buffer.
  static readonly #sendingBytes = 4 * 1024 * 1024;
  //? Measured there too: two replicas and their gateway, under ordinary traffic.
  static readonly #serverBytes = 512 * 1024 * 1024;
  static readonly #memoryShare = 0.25;
  static readonly #most = 4096;
  static readonly #least = 256;
  static readonly #leastSending = 16;
  //? Left of Bun's cap for the gateway's own calls: log export, ops, update checks.
  static readonly #spareFetches = 16;

  readonly limit: number;
  /** Why fewer places are kept than were asked for, for the log of a gateway that starts. */
  readonly shortfall: string | null;
  /** That more was asked for than the memory is good for, for the same log. */
  readonly excess: string | null;
  readonly #perAddress: OpenRequestLimits["perAddress"];
  readonly #sendingLimit: number;
  #sending: OpenRequests | null = null;
  readonly #seats: OpenRequests | undefined;
  #open = 0;
  readonly #byAddress = new Map<string, number>();
  readonly #underWay = new Map<string, number>();
  readonly #waiting = new Set<Waiter>();

  constructor({ limit, wanted = limit, fitting = wanted, sending = limit, seats, perAddress }: OpenRequestLimits) {
    this.limit = limit;
    this.shortfall =
      wanted > limit
        ? `This gateway holds ${limit} requests at once, not ${wanted}: Bun runs too few fetches at a time here, a number it reads only as it starts. Start the server with ${FetchCap.key}=${FetchCap.most} in its env.`
        : null;
    this.excess =
      wanted > fitting
        ? `${OpenRequests.limitKey}=${wanted} is over the ${fitting} this server's memory is good for: callers who all read slowly can then take more than there is. Leave it out, or give the server more memory.`
        : null;
    this.#perAddress = perAddress;
    this.#sendingLimit = Math.min(limit, sending);
    this.#seats = seats;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env, memoryBytes = OpenRequests.#memory()): OpenRequests {
    const spendable = memoryBytes * OpenRequests.#memoryShare;
    const fitting = Math.max(OpenRequests.#least, Math.floor(spendable / OpenRequests.#openBytes));
    const asked = OpenRequests.#count(env[OpenRequests.limitKey]);
    const wanted = asked ?? Math.min(OpenRequests.#most, fitting);
    //? Half, since the calls pages make to their own server may take as many places again.
    const reachable = Math.max(1, Math.floor((FetchCap.held(env) - OpenRequests.#spareFetches) / 2));
    const perAddress = env[OpenRequests.perAddressKey]?.trim().toLowerCase();
    return new OpenRequests({
      limit: Math.min(wanted, reachable),
      wanted,
      fitting,
      sending: Math.max(
        OpenRequests.#leastSending,
        Math.floor(Math.min(spendable, (memoryBytes - OpenRequests.#serverBytes) / 2) / OpenRequests.#sendingBytes),
        Math.floor(((asked ?? 0) * OpenRequests.#openBytes) / OpenRequests.#sendingBytes),
      ),
      perAddress: perAddress === "off" || perAddress === "0" ? null : (OpenRequests.#count(perAddress) ?? "share"),
    });
  }

  static #memory(): number {
    return MemoryLimit.parseBytesEnv("AKAN_MEMORY_LIMIT") ?? MemoryLimit.readCgroupBytes() ?? os.totalmem();
  }

  static #count(value: string | undefined): number | null {
    const count = Number(value?.trim() || Number.NaN);
    return Number.isInteger(count) && count > 0 ? count : null;
  }

  get count(): number {
    return this.#open;
  }

  get waiting(): number {
    return this.#waiting.size;
  }

  /** The places for long answers, which take the memory: fewer, and twice as many may wait for one. */
  get sending(): OpenRequests {
    const limits = { limit: this.#sendingLimit, perAddress: this.#perAddress };
    this.#sending ??= new OpenRequests({ ...limits, seats: new OpenRequests(limits) });
    return this.#sending;
  }

  /**
   * As `admit`, but a call a page makes to its own server waits up to `waitMs` for a place: refused, it would break a
   * page that was taken, and none of the places it waits for is held by a page.
   */
  enter(caller: OpenRequestCaller, waitMs: number): OpenRequestAdmission | Promise<OpenRequestAdmission> {
    return this.isOwnCall(caller) ? this.#within(caller, waitMs) : this.admit(caller);
  }

  async #within(caller: OpenRequestCaller, waitMs: number): Promise<OpenRequestAdmission> {
    const turn = this.queue(caller);
    if (typeof turn === "string") return turn;
    const timer = setTimeout(turn.leave, waitMs);
    const admitted = await turn.admission;
    clearTimeout(timer);
    return admitted;
  }

  /** As `admit`, with a turn at the next place where none is free, and a seat to wait on. */
  queue(caller: OpenRequestCaller, size = 1): OpenRequestTurn | "limit" | "address" {
    //? Behind one that waits for a whole place, or small ones would keep taking the parts of it that come free.
    const isNext = ![...this.#waiting].some((waiter) => this.#refusalOf(waiter.caller, waiter.size) === "limit");
    const atOnce = isNext ? this.admit(caller, size) : "limit";
    if (typeof atOnce === "function") return { admission: Promise.resolve(atOnce), leave: atOnce };
    const seat = this.#seats?.admit(caller, size / 2);
    if (typeof seat === "string") return seat;
    const { promise: admission, resolve } = Promise.withResolvers<OpenRequestAdmission>();
    const waiter: Waiter = {
      caller,
      size,
      admitted: (release) => {
        seat?.();
        leave = release;
        resolve(release);
      },
    };
    let leave = () => {
      this.#waiting.delete(waiter);
      seat?.();
      resolve(atOnce);
      this.#handOn();
    };
    this.#waiting.add(waiter);
    return { admission, leave: () => leave() };
  }

  //? Past the ones it is not for: a caller whose address holds its share must not keep a free place from the next.
  #handOn() {
    for (const waiter of this.#waiting) {
      const admission = this.admit(waiter.caller, waiter.size);
      if (admission === "limit") return;
      if (admission === "address") continue;
      this.#waiting.delete(waiter);
      waiter.admitted(admission);
    }
  }

  isOwnCall({ madeFor, peer }: OpenRequestCaller): boolean {
    return madeFor !== null && this.#underWay.has(madeFor) && OpenRequests.#isLoopback(peer);
  }

  /** A function that ends the request's stay, or why there is no place for it. Its `size` is the part of one it takes. */
  admit(caller: OpenRequestCaller, size = 1): OpenRequestAdmission {
    const refusal = this.#refusalOf(caller, size);
    if (refusal) return refusal;
    const { traceId } = caller;
    const address = this.#countedAddressOf(caller);
    this.#open += size;
    //? Counted: with trace adoption on, a page and the calls it makes go by one id.
    OpenRequests.#add(this.#underWay, traceId, 1);
    if (address !== null) OpenRequests.#add(this.#byAddress, address, size);
    let isOver = false;
    return () => {
      if (isOver) return;
      isOver = true;
      this.#open -= size;
      OpenRequests.#add(this.#underWay, traceId, -1);
      if (address !== null) OpenRequests.#add(this.#byAddress, address, -size);
      this.#handOn();
    };
  }

  #refusalOf(caller: OpenRequestCaller, size: number): "limit" | "address" | null {
    const free = (this.isOwnCall(caller) ? 2 * this.limit : this.limit) - this.#open;
    if (free < size) return "limit";
    const address = this.#countedAddressOf(caller);
    if (address === null) return null;
    //? One address alone gets half of the places and two a third each, so there is always one left for the next.
    const share = this.#perAddress === "share" ? free : (this.#perAddress ?? free);
    return (this.#byAddress.get(address) ?? 0) + size > share ? "address" : null;
  }

  #countedAddressOf(caller: OpenRequestCaller): string | null {
    return caller.client === null || this.#perAddress === null || this.isOwnCall(caller)
      ? null
      : addressBlockOf(caller.client);
  }

  static #add(counts: Map<string, number>, key: string, by: number) {
    const count = (counts.get(key) ?? 0) + by;
    if (count > 0) counts.set(key, count);
    else counts.delete(key);
  }

  static #isLoopback(peer: string | undefined): boolean {
    const address = peer ? normalizeIpAddress(peer) : "";
    return address === "::1" || address.startsWith("127.");
  }
}
