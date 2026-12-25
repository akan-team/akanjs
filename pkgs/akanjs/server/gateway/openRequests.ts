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

interface OpenRequestLimits {
  limit: number;
  /** What was asked for, where Bun's own cap leaves less. */
  wanted?: number;
  /** A fixed number for each address; `null` counts none, and `share` gives it what is still free. */
  perAddress: number | null | "share";
}

//? What the gateway has under way is bounded here and answered at once past it: left to Bun's own cap, a request waits
//? without a word, and pages that hold every place wait for good for the calls they make themselves.
export class OpenRequests {
  static readonly limitKey = "AKAN_MAX_OPEN_REQUESTS";
  static readonly perAddressKey = "AKAN_MAX_OPEN_REQUESTS_PER_IP";
  //? Measured on Bun 1.5: what a caller who stops reading costs the gateway is 430 KB for a page it compresses, 290 KB
  //? for a download and 10 KB for an event stream. All of them at the worst may then take a quarter of the memory.
  static readonly #worstBytes = 512 * 1024;
  static readonly #memoryShare = 0.25;
  static readonly #most = 4096;
  static readonly #least = 256;
  //? Left of Bun's cap for the gateway's own calls: log export, ops, update checks.
  static readonly #spareFetches = 16;

  readonly limit: number;
  /** Why fewer places are kept than were asked for, for the log of a gateway that starts. */
  readonly shortfall: string | null;
  readonly #perAddress: OpenRequestLimits["perAddress"];
  #open = 0;
  readonly #byAddress = new Map<string, number>();
  readonly #underWay = new Map<string, number>();
  readonly #waiting = new Set<() => void>();

  constructor({ limit, wanted = limit, perAddress }: OpenRequestLimits) {
    this.limit = limit;
    this.shortfall =
      wanted > limit
        ? `This gateway holds ${limit} requests at once, not ${wanted}: Bun runs too few fetches at a time here, a number it reads only as it starts. Start the server with ${FetchCap.key}=${FetchCap.most} in its env.`
        : null;
    this.#perAddress = perAddress;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env, memoryBytes = OpenRequests.#memory()): OpenRequests {
    const byMemory = Math.floor((memoryBytes * OpenRequests.#memoryShare) / OpenRequests.#worstBytes);
    const fitting = Math.min(OpenRequests.#most, Math.max(OpenRequests.#least, byMemory));
    const asked = OpenRequests.#count(env[OpenRequests.limitKey]);
    const wanted = asked ?? fitting;
    //? Half, since the calls pages make to their own server may take as many places again.
    const reachable = Math.max(1, Math.floor((FetchCap.held(env) - OpenRequests.#spareFetches) / 2));
    const perAddress = env[OpenRequests.perAddressKey]?.trim().toLowerCase();
    return new OpenRequests({
      limit: Math.min(wanted, reachable),
      wanted,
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

  /**
   * As `admit`, but a call a page makes to its own server waits up to `waitMs` for a place: refused, it would break a
   * page that was taken, and none of the places it waits for is held by a page.
   */
  enter(caller: OpenRequestCaller, waitMs: number): OpenRequestAdmission | Promise<OpenRequestAdmission> {
    const admission = this.admit(caller);
    return admission === "limit" && this.#isOwnCall(caller) ? this.#placeWithin(caller, waitMs) : admission;
  }

  async #placeWithin(caller: OpenRequestCaller, waitMs: number): Promise<OpenRequestAdmission> {
    const deadline = performance.now() + waitMs;
    for (let left = waitMs; left > 0; left = deadline - performance.now()) {
      const { promise: freed, resolve } = Promise.withResolvers<void>();
      const timer = setTimeout(resolve, left);
      this.#waiting.add(resolve);
      await freed;
      clearTimeout(timer);
      this.#waiting.delete(resolve);
      const admission = this.admit(caller);
      if (admission !== "limit") return admission;
    }
    return "limit";
  }

  //? Taken out as it is woken, or two places freed in one turn would both be told to the same call.
  #wakeNext() {
    const [next] = this.#waiting;
    if (!next) return;
    this.#waiting.delete(next);
    next();
  }

  #isOwnCall({ madeFor, peer }: OpenRequestCaller): boolean {
    return madeFor !== null && this.#underWay.has(madeFor) && OpenRequests.#isLoopback(peer);
  }

  /** A function that ends the request's stay, or why there is no place for it. */
  admit(caller: OpenRequestCaller): OpenRequestAdmission {
    const { client, traceId } = caller;
    const isOwnCall = this.#isOwnCall(caller);
    const free = (isOwnCall ? 2 * this.limit : this.limit) - this.#open;
    if (free <= 0) return "limit";
    const address = isOwnCall || client === null || this.#perAddress === null ? null : addressBlockOf(client);
    const held = address === null ? 0 : (this.#byAddress.get(address) ?? 0);
    //? One address alone gets half of the places and two a third each, so there is always one left for the next.
    if (address !== null && held >= (this.#perAddress === "share" ? free : (this.#perAddress ?? free)))
      return "address";
    this.#open += 1;
    //? Counted: with trace adoption on, a page and the calls it makes go by one id.
    OpenRequests.#add(this.#underWay, traceId, 1);
    if (address !== null) OpenRequests.#add(this.#byAddress, address, 1);
    let isOver = false;
    return () => {
      if (isOver) return;
      isOver = true;
      this.#open -= 1;
      OpenRequests.#add(this.#underWay, traceId, -1);
      if (address !== null) OpenRequests.#add(this.#byAddress, address, -1);
      this.#wakeNext();
    };
  }

  static #add(counts: Map<string, number>, key: string, by: 1 | -1) {
    const count = (counts.get(key) ?? 0) + by;
    if (count > 0) counts.set(key, count);
    else counts.delete(key);
  }

  static #isLoopback(peer: string | undefined): boolean {
    const address = peer ? normalizeIpAddress(peer) : "";
    return address === "::1" || address.startsWith("127.");
  }
}
