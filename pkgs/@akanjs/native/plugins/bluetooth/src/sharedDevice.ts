import { bytesToBase64 } from "../../../packages/core/src/args.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { BluetoothService } from "./index.ts";
import { type LinkFailure, LONGEST_VALUE, pieces } from "./link.ts";

export interface CharacteristicOf {
  service: string;
  characteristic: string;
}

/** What a device offers, as the shell read it. */
export interface DeviceOffer {
  name: string | null;
  services: BluetoothService[];
}

/** One page's use of a device. */
export interface DeviceUser {
  lost(failure: LinkFailure): void;
  /** Other services than before, on the same connection. */
  changed(): void;
  value(of: CharacteristicOf, value: string): void;
}

interface Subscription {
  users: Set<DeviceUser>;
  /** null: to be asked for again. */
  on: Promise<unknown> | null;
}

const keyOf = ({ service, characteristic }: CharacteristicOf) => `${service} ${characteristic}`;

/** One device on the computer's radio, for every page that uses it: the first connects it and the last lets it go. */
export class SharedDevice {
  readonly #id: string;
  readonly #shell: DesktopContext["shell"];
  readonly #unused: () => void;
  readonly #users = new Set<DeviceUser>();
  readonly #subscriptions = new Map<string, Subscription>();
  #up: Promise<unknown> | null = null;
  #pairing: Promise<unknown> | null = null;
  #offer: Promise<DeviceOffer> | null = null;
  #writing: Promise<unknown> = Promise.resolve();

  constructor(id: string, shell: DesktopContext["shell"], unused: () => void) {
    this.#id = id;
    this.#shell = shell;
    this.#unused = unused;
  }

  /** Settles once the device is connected, now or by what is under way. */
  open(user: DeviceUser): Promise<unknown> {
    //? A page that opens again what it alone has open is not served by the connection it has.
    if (this.#users.size === 1 && this.#users.has(user)) this.#forget();
    this.#users.add(user);
    if (!this.#up) {
      const up = this.#call("connect");
      this.#up = up;
      up.catch(() => {
        if (this.#up === up) this.#up = null;
      });
    }
    return this.#up;
  }

  /** Settles once the device is paired, at once where it is; the person is asked once for every page that waits. */
  pair(): Promise<unknown> {
    if (!this.#pairing) {
      const pairing = this.#call("pair").finally(() => {
        if (this.#pairing === pairing) this.#pairing = null;
      });
      this.#pairing = pairing;
    }
    return this.#pairing;
  }

  /** Without its services the connection is of no use to any page, so the next `open` makes a new one. */
  offer(): Promise<DeviceOffer> {
    if (!this.#offer) {
      const offer = this.#call("discover") as Promise<DeviceOffer>;
      this.#offer = offer;
      offer.catch(() => {
        if (this.#offer === offer) this.#forget();
      });
    }
    return this.#offer;
  }

  async read(of: CharacteristicOf): Promise<{ value: string }> {
    return (await this.#call("read", { ...of })) as { value: string };
  }

  /** One write after the other, whichever pages they come from: their pieces must not mix. */
  write(of: CharacteristicOf, bytes: Uint8Array, response: boolean, isOver: () => boolean): Promise<void> {
    const written = this.#writing.then(async () => {
      if (isOver()) return;
      const room = Number(await this.#call("room", { response }));
      for (const [start, end] of pieces(bytes.length, Math.max(1, Math.min(room, LONGEST_VALUE)))) {
        if (isOver()) return;
        await this.#call("write", { ...of, response, value: bytesToBase64(bytes.subarray(start, end)) });
      }
    });
    this.#writing = written.catch(() => {});
    return written;
  }

  /** Settles once the device sends this value; every user of it gets each one. */
  notify(of: CharacteristicOf, user: DeviceUser): Promise<unknown> {
    const key = keyOf(of);
    const subscription = this.#subscriptions.get(key) ?? { users: new Set(), on: null };
    this.#subscriptions.set(key, subscription);
    subscription.users.add(user);
    if (!subscription.on) {
      const on = this.#call("notify", { ...of, on: true });
      subscription.on = on;
      on.catch(() => {
        if (subscription.on === on && this.#subscriptions.get(key) === subscription) this.#subscriptions.delete(key);
      });
    }
    return subscription.on;
  }

  async silence(of: CharacteristicOf, user: DeviceUser): Promise<void> {
    const key = keyOf(of);
    const subscription = this.#subscriptions.get(key);
    if (!subscription?.users.delete(user) || subscription.users.size > 0) return;
    this.#subscriptions.delete(key);
    await this.#call("notify", { ...of, on: false }).catch(() => {});
  }

  leave(user: DeviceUser) {
    const used = this.#users.delete(user);
    if (this.#users.size === 0) {
      this.#forget();
      this.#unused();
      if (used) this.#call("cancel").catch(() => {});
      return;
    }
    for (const key of [...this.#subscriptions.keys()]) {
      const [service = "", characteristic = ""] = key.split(" ");
      void this.silence({ service, characteristic }, user);
    }
  }

  lost(failure: LinkFailure) {
    this.#forget();
    for (const user of [...this.#users]) user.lost(failure);
  }

  changed() {
    this.#offer = null;
    for (const subscription of this.#subscriptions.values()) subscription.on = null;
    for (const user of [...this.#users]) user.changed();
  }

  value(of: CharacteristicOf, value: string) {
    for (const user of [...(this.#subscriptions.get(keyOf(of))?.users ?? [])]) user.value(of, value);
  }

  #forget() {
    this.#up = null;
    this.#pairing = null;
    this.#offer = null;
    this.#subscriptions.clear();
  }

  #call(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    return this.#shell(`bluetooth.${op}`, { ...args, id: this.#id });
  }
}
