import type { ErrorCode } from "../../../packages/core/src/index.ts";

export type LinkState = "connected" | "reconnecting" | "disconnected";

export interface LinkFailure {
  code: ErrorCode;
  message: string;
}

/** What a link asks of the radio. Each request ends with the call to the link named beside it, or with `lost`. */
export interface LinkDriver {
  /** `opened`. Lets go of an earlier attempt first. `again`: the device was connected before. */
  open(again: boolean): void;
  /** `prepared`, once the services are known. */
  prepare(): void;
  /** `notified`, also where the device has it no more: the new services tell the app. */
  notify(key: string): void;
  /** `waited`, unless `shut` comes first. */
  waitFor(ms: number): void;
  /** Ends the connection and whatever still runs. */
  shut(): void;
  /** The answer to the app's connect, once. What happens later goes to `tell`. */
  answer(failure: LinkFailure | null): void;
  tell(state: LinkState): void;
}

type Phase = "new" | "opening" | "preparing" | "restoring" | "connected" | "waiting" | "parked" | "closed";

const FIRST_WAIT_MS = 500;
const LONGEST_WAIT_MS = 30_000;
const OFF: LinkFailure = { code: "NOT_FOUND", message: "Bluetooth is off" };
const NO_ANSWER: LinkFailure = { code: "NOT_FOUND", message: "the device did not answer" };
const CLOSED: LinkFailure = { code: "CANCELLED", message: "disconnected before the device answered" };

/**
 * The life of one connection, without a radio. ios/BluetoothLink.swift and android/BluetoothLink.kt are the same
 * machine; test/vectors/link.json runs over all three.
 */
export class BluetoothLink {
  readonly #driver: LinkDriver;
  readonly #wanted = new Set<string>();
  #reconnect: boolean;
  #phase: Phase = "new";
  #missing: string[] = [];
  #failures = 0;
  #failure: LinkFailure | null = null;
  #answered = false;
  #up = false;
  #radio = true;

  constructor(driver: LinkDriver, reconnect: boolean) {
    this.#driver = driver;
    this.#reconnect = reconnect;
  }

  get connected() {
    return this.#phase === "connected";
  }

  /** Whether other services than before would be news. */
  get hasServices() {
    return this.#phase === "restoring" || this.#phase === "connected";
  }

  start() {
    this.#open();
  }

  /** In place of `start`, for a device the app keeps: it is waited for as long as it takes. `radio`: Bluetooth is on. */
  resume(radio: boolean) {
    this.#answered = true;
    this.#radio = radio;
    this.#open();
  }

  /** A second connect of the same device that wants it to come back. */
  keep() {
    this.#reconnect = true;
  }

  subscribed(key: string) {
    this.#wanted.add(key);
  }

  unsubscribed(key: string) {
    this.#wanted.delete(key);
  }

  opened() {
    if (this.#phase !== "opening") return;
    this.#phase = "preparing";
    this.#driver.prepare();
  }

  prepared() {
    if (this.#phase !== "preparing") return;
    this.#missing = [...this.#wanted];
    this.#restore();
  }

  notified() {
    if (this.#phase !== "restoring") return;
    this.#missing.shift();
    this.#restore();
  }

  /** The device has other services than before, on the same connection. */
  changed() {
    if (!this.hasServices) return;
    this.#phase = "preparing";
    this.#driver.prepare();
  }

  lost(failure: LinkFailure) {
    if (!["opening", "preparing", "restoring", "connected"].includes(this.#phase)) return;
    if (this.#answered && !this.#reconnect) this.refused(failure);
    else if (this.#up) {
      this.#down();
      this.#open();
    } else {
      this.#failure = failure;
      this.#phase = "waiting";
      this.#driver.waitFor(Math.min(FIRST_WAIT_MS * 2 ** this.#failures++, LONGEST_WAIT_MS));
    }
  }

  waited() {
    if (this.#phase === "waiting") this.#open();
  }

  /** The time for the first connection is over. */
  late() {
    if (!this.#answered) this.refused(this.#failure ?? NO_ANSWER);
  }

  /** Ends for a reason that trying again does not change. */
  refused(failure: LinkFailure) {
    if (this.#phase === "closed") return;
    this.#phase = "closed";
    this.#driver.shut();
    if (this.#answered) this.#driver.tell("disconnected");
    else this.#answer(failure);
  }

  radio(on: boolean) {
    if (this.#radio === on || this.#phase === "closed") return;
    this.#radio = on;
    if (on) {
      if (this.#phase === "parked") this.#open();
    } else if (!this.#answered || !this.#reconnect) this.refused(OFF);
    else {
      if (this.#up) this.#down();
      this.#phase = "parked";
      this.#driver.shut();
    }
  }

  /** The app is done with the device, or its page left. */
  close() {
    if (this.#phase === "closed") return;
    this.#phase = "closed";
    this.#driver.shut();
    if (!this.#answered) this.#answer(CLOSED);
  }

  #open() {
    this.#phase = this.#radio ? "opening" : "parked";
    if (this.#radio) this.#driver.open(this.#answered);
  }

  #down() {
    this.#up = false;
    this.#driver.tell("reconnecting");
  }

  #restore() {
    const [next] = this.#missing;
    if (next !== undefined) {
      this.#phase = "restoring";
      this.#driver.notify(next);
      return;
    }
    this.#phase = "connected";
    this.#failures = 0;
    this.#up = true;
    if (this.#answered) this.#driver.tell("connected");
    else this.#answer(null);
  }

  #answer(failure: LinkFailure | null) {
    this.#answered = true;
    this.#driver.answer(failure);
  }
}

/** Where a value is cut: [start, end) of each write. An empty value is one empty write. */
export function pieces(length: number, size: number): [number, number][] {
  const cuts: [number, number][] = [];
  for (let start = 0; start < length || start === 0; start += size) cuts.push([start, Math.min(start + size, length)]);
  return cuts;
}

/** The longest value a characteristic holds (Bluetooth Core, Vol 3 Part F 3.2.9): a longer one takes several writes. */
export const LONGEST_VALUE = 512;
