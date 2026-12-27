import { base64ToBytes, bytesToBase64, invalidArgs } from "../../../packages/core/src/args.ts";
import { definePlugin } from "../../../packages/core/src/index.ts";
import { fullUuid, shortUuid } from "../../bluetooth/src/uuid.ts";

export interface KeptCharacteristic {
  service: string;
  characteristic: string;
}

export interface KeptDevice {
  id: string;
  name: string | null;
  title: string;
  connected: boolean;
}

/** The calls the exported functions make. UUIDs cross whole ("0000180d-0000-…"), values as base64. */
export interface BluetoothBackgroundApi {
  keep(options: { id: string; title: string; subscribe: KeptCharacteristic[] }): Promise<void>;
  release(options: { id: string }): Promise<void>;
  list(): Promise<{ devices: KeptDevice[] }>;
}

export interface BluetoothBackgroundEvents {
  device: {
    id: string;
    name: string | null;
    connected: boolean;
    values: { service: string; characteristic: string; value: string; at: number }[];
    lost: number;
  };
}

export const bluetoothBackground = definePlugin<BluetoothBackgroundApi, BluetoothBackgroundEvents>(
  "bluetooth-background",
  { methods: ["keep", "release", "list"], events: ["device"] },
);

export interface KeepDeviceOptions {
  /** What the user connected and why, in their words. Android shows it in a notification for as long as it is kept. */
  title: string;
  /** What the device sends by itself, named as in `connectDevice(id).services`: `{ service: "180d", characteristic: "2a37" }`. */
  subscribe: KeptCharacteristic[];
}

export interface KeptValue extends KeptCharacteristic {
  value: DataView;
  /** When it reached the phone, ms since the Unix epoch. */
  at: number;
}

export interface KeptDeviceEvent {
  id: string;
  name: string | null;
  /** Whether it is connected now, not when the values came. */
  connected: boolean;
  /** Those nobody had yet, the oldest first, at most 500 at a time. Empty when only `connected` changed. */
  values: KeptValue[];
  /** How many older ones are gone, because more than 1 MB of this device waited. */
  lost: number;
}

/**
 * Stays connected to a device of scanDevices while the app is not on the screen, and connects again each time it comes
 * near, until `releaseDevice` or a sign-out. Values go to `onKeptDevice`, or to the `device` handler of the app's
 * background.ts while no page on the screen listens, at most about once a minute; what neither took is kept.
 *
 * It resolves without waiting for the device, and a second call for the same one changes what is asked of it. From the
 * screen only. Asks for the permission when it was never asked. PERMISSION_DENIED: the person refused.
 *
 * iOS starts the app for the device, until the user swipes the app away. Android goes on after that, with a notification.
 */
export const keepDevice = async (id: string, { title, subscribe }: KeepDeviceOptions): Promise<void> => {
  if (!title.trim()) throw invalidArgs("title says what the user connected");
  if (!subscribe.length) throw invalidArgs("subscribe names at least one characteristic");
  await bluetoothBackground.keep({
    id,
    title,
    subscribe: subscribe.map(({ service, characteristic }, index) => ({
      service: fullUuid(service, `subscribe[${index}].service`),
      characteristic: fullUuid(characteristic, `subscribe[${index}].characteristic`),
    })),
  });
};

/** Lets go of the device. Values nobody had yet still arrive. */
export const releaseDevice = (id: string): Promise<void> => bluetoothBackground.release({ id });

export const keptDevices = async (): Promise<KeptDevice[]> => (await bluetoothBackground.list()).devices;

/**
 * For the page on the screen: at once with each kept device and what came of it while nobody listened, then with every
 * value and each time the device comes or goes. Returns the function that ends it.
 */
export const onKeptDevice = (heard: (event: KeptDeviceEvent) => void): (() => void) =>
  bluetoothBackground.listen("device", (event) => heard(keptDeviceEvent(event)));

/** @internal What the shell tells, as a page and a handler get it. */
export const keptDeviceEvent = (event: BluetoothBackgroundEvents["device"]): KeptDeviceEvent => ({
  ...event,
  values: event.values.map(({ service, characteristic, value, at }) => ({
    service: shortUuid(service),
    characteristic: shortUuid(characteristic),
    value: new DataView(base64ToBytes(value).buffer),
    at,
  })),
});

/** @internal The way back, for `background.run`. */
export const toldDeviceEvent = (event: KeptDeviceEvent): BluetoothBackgroundEvents["device"] => ({
  ...event,
  values: event.values.map(({ service, characteristic, value, at }) => ({
    service: fullUuid(service, "service"),
    characteristic: fullUuid(characteristic, "characteristic"),
    value: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
    at,
  })),
});
