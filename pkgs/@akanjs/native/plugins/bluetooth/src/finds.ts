import type { BluetoothDevice } from "./index.ts";

/** Devices announce themselves at least every 10.24 seconds, so one that is silent this long is gone. */
const KEPT_MS = 30_000;

/** The devices a scan hears, the first found first: BluetoothFinds of ios/BluetoothHub.swift and android/BluetoothHub.kt. */
export class BluetoothFinds {
  readonly #found = new Map<string, BluetoothDevice & { heard: number }>();

  get list(): BluetoothDevice[] {
    return [...this.#found.values()].map(({ heard: _heard, ...device }) => device);
  }

  /** One advertisement; name, strength and services may come in separate ones. */
  heard({ id, name, rssi, services }: BluetoothDevice, now: number) {
    const before = this.#found.get(id);
    this.#found.set(id, {
      id,
      name: name ?? before?.name ?? null,
      rssi: rssi ?? before?.rssi ?? null,
      services: [...new Set([...(before?.services ?? []), ...services])],
      heard: now,
    });
  }

  /** Whether one left the list. */
  forget(now: number): boolean {
    const silent = [...this.#found.values()].filter(({ heard }) => now - heard > KEPT_MS);
    for (const { id } of silent) this.#found.delete(id);
    return silent.length > 0;
  }

  clear() {
    this.#found.clear();
  }
}
