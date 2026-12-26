import { AkanNativeError, type Plugin } from "../../../packages/core/src/index.ts";
import type { BluetoothApi, BluetoothDevice, BluetoothEvents, ScanOptions } from "./index.ts";
import { fullUuids, shortUuid } from "./uuid.ts";

interface Scan {
  services: string[];
  onDevices: (devices: BluetoothDevice[]) => void;
  onError?: (error: AkanNativeError) => void;
}

/** The scans of a page as the one the system runs: for all their services together, and each shown its own part. */
export class DeviceScans {
  readonly #plugin: Plugin<BluetoothApi, BluetoothEvents>;
  readonly #scans = new Set<Scan>();
  #listeners: (() => void)[] = [];
  #running: string | null = null;
  #devices: BluetoothDevice[] = [];
  #updating = false;

  constructor(plugin: Plugin<BluetoothApi, BluetoothEvents>) {
    this.#plugin = plugin;
  }

  add({ services, onError }: ScanOptions, onDevices: (devices: BluetoothDevice[]) => void): () => void {
    const scan: Scan = { services: fullUuids(services).map(shortUuid), onDevices, onError };
    this.#scans.add(scan);
    if (this.#devices.length > 0) this.#show(scan);
    this.#update();
    return () => {
      if (this.#scans.delete(scan)) this.#update();
    };
  }

  /** One microtask later: an effect that React runs twice starts one scan, and Android refuses the sixth in 30 seconds. */
  #update() {
    if (this.#updating) return;
    this.#updating = true;
    queueMicrotask(() => {
      this.#updating = false;
      this.#run();
    });
  }

  #run() {
    const scans = [...this.#scans];
    if (scans.length === 0) return this.#stop();
    const services = scans.some((scan) => scan.services.length === 0)
      ? []
      : [...new Set(scans.flatMap((scan) => scan.services))].sort();
    const wanted = services.join();
    if (this.#running === wanted) return;
    if (this.#running === null) this.#listen();
    this.#running = wanted;
    this.#plugin.startScan({ services: fullUuids(services) }).catch((error: unknown) => {
      if (this.#running === wanted) this.#fail(AkanNativeError.from(error));
    });
  }

  #listen() {
    this.#listeners = [
      this.#plugin.listen("scanError", ({ code, message }) => this.#fail(new AkanNativeError(code, message))),
      this.#plugin.listen("devices", ({ devices }) => {
        this.#devices = devices.map((device) => ({ ...device, services: device.services.map(shortUuid) }));
        for (const scan of [...this.#scans]) this.#show(scan);
      }),
    ];
  }

  #show({ services, onDevices }: Scan) {
    onDevices(
      services.length === 0
        ? this.#devices
        : this.#devices.filter((device) => device.services.some((service) => services.includes(service))),
    );
  }

  #fail(error: AkanNativeError) {
    const failed = [...this.#scans];
    this.#scans.clear();
    this.#forget();
    for (const { onError } of failed) {
      if (onError) onError(error);
      else console.warn("[akan-native] scanDevices failed", error);
    }
  }

  #stop() {
    if (this.#running === null) return;
    this.#forget();
    this.#plugin.stopScan().catch((error: unknown) => console.warn("[akan-native] stopScan failed", error));
  }

  #forget() {
    this.#running = null;
    this.#devices = [];
    for (const stop of this.#listeners) stop();
    this.#listeners = [];
  }
}
