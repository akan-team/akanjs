import { base64ToBytes, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { BluetoothEvents, CharacteristicProperty } from "./index.ts";
import { BluetoothLink, type LinkDriver, type LinkFailure, type LinkState } from "./link.ts";
import type { CharacteristicOf, DeviceOffer, DeviceUser, SharedDevice } from "./sharedDevice.ts";

const FIRST_CONNECTION_MS = 30_000;
const LOST: LinkFailure = { code: "NOT_FOUND", message: "the connection was lost" };

export const refusal = ({ code, message }: LinkFailure) =>
  new AkanNativeError(code, message, { retryable: code === "NOT_FOUND" });

export interface SessionPage {
  /** The computer's own link to the device, which other pages may use too. */
  device(id: string): SharedDevice;
  emit<Event extends "connection" | "values">(event: Event, data: BluetoothEvents[Event]): void;
  ended(id: string): void;
}

interface PageCall {
  over: boolean;
  reject(error: AkanNativeError): void;
}

/** One device of one page, driven by its link: BluetoothSession of ios/BluetoothSession.swift, over the shell's radio. */
export class DeviceSession implements LinkDriver, DeviceUser {
  readonly link: BluetoothLink;
  readonly #id: string;
  readonly #page: SessionPage;
  readonly #calls = new Set<PageCall>();
  readonly #bond: boolean;
  #offer: DeviceOffer = { name: null, services: [] };
  #waiting: PromiseWithResolvers<DeviceOffer>[] = [];
  /** Counts what the link asked for: an answer that comes after the next request belongs to nobody. */
  #turn = 0;
  #pairing = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #deadline: ReturnType<typeof setTimeout>;

  constructor(id: string, { reconnect, bond }: { reconnect: boolean; bond: boolean }, page: SessionPage) {
    this.#id = id;
    this.#bond = bond;
    this.#page = page;
    this.link = new BluetoothLink(this, reconnect);
    this.#deadline = setTimeout(() => this.#late(), FIRST_CONNECTION_MS);
  }

  get #device() {
    return this.#page.device(this.#id);
  }

  /** Answers now, or once what is under way has connected the device. */
  connect(): Promise<DeviceOffer> {
    if (this.link.connected) return Promise.resolve(this.#offer);
    const waiting = Promise.withResolvers<DeviceOffer>();
    this.#waiting.push(waiting);
    return waiting.promise;
  }

  async read(of: CharacteristicOf): Promise<{ value: string }> {
    this.#properties(of);
    return await this.#call(() => this.#device.read(of));
  }

  async write(of: CharacteristicOf, value: string, response: boolean | undefined, signal?: AbortSignal) {
    const properties = this.#properties(of);
    const bytes = base64ToBytes(value);
    const confirmed = response ?? properties.includes("write");
    if (!properties.includes(confirmed ? "write" : "writeWithoutResponse"))
      throw invalidArgs(`${of.characteristic} takes no write with${confirmed ? "" : "out"} a response`);
    await this.#call((call) => this.#device.write(of, bytes, confirmed, () => call.over || signal?.aborted === true));
  }

  async subscribe(of: CharacteristicOf) {
    const properties = this.#properties(of);
    if (!properties.includes("notify") && !properties.includes("indicate"))
      throw invalidArgs(`${of.characteristic} sends no values by itself`);
    await this.#call(() => this.#device.notify(of, this));
    this.link.subscribed(`${of.service} ${of.characteristic}`);
  }

  async unsubscribe(of: CharacteristicOf) {
    this.link.unsubscribed(`${of.service} ${of.characteristic}`);
    if (this.link.connected) await this.#call(() => this.#device.silence(of, this)).catch(() => {});
  }

  open() {
    this.#ask(this.#device.open(this), () => this.link.opened());
  }

  prepare() {
    if (!this.#bond) return this.#search();
    this.#pairing = true;
    this.#ask(
      this.#device.pair(),
      () => {
        this.#pairing = false;
        this.#search();
      },
      (failure) => (failure.code === "PERMISSION_DENIED" ? this.link.refused(failure) : this.lost(failure)),
    );
  }

  notify(key: string) {
    const [service = "", characteristic = ""] = key.split(" ");
    const of = { service, characteristic };
    if (!this.#find(of)) return this.link.notified();
    this.#ask(this.#device.notify(of, this), () => this.link.notified());
  }

  waitFor(ms: number) {
    this.#timer = setTimeout(() => this.link.waited(), ms);
  }

  shut() {
    clearTimeout(this.#timer);
    clearTimeout(this.#deadline);
    this.#drop();
    this.#device.leave(this);
  }

  answer(failure: LinkFailure | null) {
    clearTimeout(this.#deadline);
    this.#settle(failure);
    if (failure) this.#page.ended(this.#id);
  }

  tell(state: LinkState) {
    if (state !== "reconnecting") this.#settle(state === "connected" ? null : LOST);
    if (state === "disconnected") this.#page.ended(this.#id);
    this.#page.emit("connection", { id: this.#id, state, services: this.#offer.services });
  }

  lost(failure: LinkFailure) {
    this.#drop();
    this.link.lost(failure);
  }

  changed() {
    if (!this.link.hasServices) return;
    this.#drop();
    this.link.changed();
  }

  value(of: CharacteristicOf, value: string) {
    this.#page.emit("values", { values: [{ id: this.#id, ...of, value }] });
  }

  /** The person may still be typing the number the device shows. */
  #late() {
    if (this.#pairing) this.#deadline = setTimeout(() => this.#late(), FIRST_CONNECTION_MS);
    else this.link.late();
  }

  #search() {
    this.#ask(this.#device.offer(), (offer) => {
      this.#offer = offer;
      this.link.prepared();
    });
  }

  #find({ service, characteristic }: CharacteristicOf): CharacteristicProperty[] | undefined {
    return this.#offer.services
      .filter(({ uuid }) => uuid === service)
      .flatMap(({ characteristics }) => characteristics)
      .find(({ uuid }) => uuid === characteristic)?.properties;
  }

  #properties(of: CharacteristicOf): CharacteristicProperty[] {
    if (!this.link.connected) throw refusal({ code: "NOT_FOUND", message: "the device is not connected now" });
    const properties = this.#find(of);
    if (properties) return properties;
    throw new AkanNativeError("NOT_FOUND", `the device has no ${of.characteristic} in ${of.service}`);
  }

  /** Goes on with the link's step once `asked` is answered. */
  #ask<Answer>(
    asked: Promise<Answer>,
    next: (answer: Answer) => void,
    failed = (failure: LinkFailure) => this.lost(failure),
  ) {
    const turn = ++this.#turn;
    asked.then(
      (answer) => {
        if (turn === this.#turn) next(answer);
      },
      (error: unknown) => {
        if (turn === this.#turn) failed(AkanNativeError.from(error));
      },
    );
  }

  /** A call of the page. The end of the connection answers it, whatever the shell still says. */
  #call<Answer>(run: (call: PageCall) => Promise<Answer>): Promise<Answer> {
    const { promise, resolve, reject } = Promise.withResolvers<Answer>();
    const call: PageCall = { over: false, reject };
    this.#calls.add(call);
    run(call).then(
      (answer) => {
        this.#calls.delete(call);
        resolve(answer);
      },
      (error: unknown) => {
        this.#calls.delete(call);
        reject(refusal(AkanNativeError.from(error)));
      },
    );
    return promise;
  }

  /** What the device was asked and does not answer any more. */
  #drop() {
    this.#turn++;
    this.#pairing = false;
    for (const call of this.#calls) {
      call.over = true;
      call.reject(refusal(LOST));
    }
    this.#calls.clear();
  }

  #settle(failure: LinkFailure | null) {
    for (const { resolve, reject } of this.#waiting.splice(0)) {
      if (failure) reject(refusal(failure));
      else resolve(this.#offer);
    }
  }
}
