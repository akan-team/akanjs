import type { BluetoothLink } from "./link.ts";

export interface HubScanner {
  /** `services` empty: every device. A second start changes what the running scan looks for. */
  startScan(services: string[]): void;
  stopScan(): void;
}

/**
 * The scan and the connections of one page, without a radio: BluetoothHub of ios/BluetoothHub.swift and
 * android/BluetoothHub.kt, over the same steps of test/vectors/link.json.
 */
export class BluetoothHub<Session extends { link: BluetoothLink }> {
  readonly #scanner: HubScanner;
  readonly #sessions = new Map<string, Session>();
  #scan: string[] | null = null;
  #on: boolean;

  constructor(scanner: HubScanner, on = true) {
    this.#scanner = scanner;
    this.#on = on;
  }

  get on() {
    return this.#on;
  }

  scan(services: string[]) {
    if (this.#scan?.join() === services.join()) return;
    this.#scan = services;
    if (this.#on) this.#scanner.startScan(services);
  }

  still() {
    if (!this.#scan) return;
    this.#scan = null;
    this.#scanner.stopScan();
  }

  session(id: string): Session | undefined {
    return this.#sessions.get(id);
  }

  open(id: string, session: Session) {
    this.#sessions.set(id, session);
    session.link.start();
  }

  /** A connection that ended by itself. */
  ended(id: string) {
    this.#sessions.delete(id);
  }

  disconnect(id: string) {
    const session = this.#sessions.get(id);
    this.#sessions.delete(id);
    session?.link.close();
  }

  radio(on: boolean) {
    if (this.#on === on) return;
    this.#on = on;
    if (on && this.#scan) this.#scanner.startScan(this.#scan);
    for (const { link } of [...this.#sessions.values()]) link.radio(on);
  }

  /** The page is gone, and what it scanned for and connected to with it. */
  leave() {
    this.still();
    const left = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const { link } of left) link.close();
  }
}
