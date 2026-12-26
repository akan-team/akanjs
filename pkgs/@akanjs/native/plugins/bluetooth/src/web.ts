import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { errorMessage, errorName } from "../../../packages/core/src/errors.ts";
import { AkanNativeError, defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { BluetoothApi, BluetoothDevice, BluetoothEvents, BluetoothState } from "./index.ts";
import type { WebBluetooth, WebDevice } from "./webBluetooth.ts";
import { WebLink } from "./webLink.ts";

let emitConnection: ((event: BluetoothEvents["connection"]) => void) | null = null;
let emitValues: ((event: BluetoothEvents["values"]) => void) | null = null;
/** What the person chose on this page: a browser gives a page no device for an id it kept. */
const picked = new Map<string, WebDevice>();
const links = new Map<string, WebLink>();

const bluetooth = (): WebBluetooth | undefined =>
  typeof navigator === "undefined" ? undefined : (navigator as Navigator & { bluetooth?: WebBluetooth }).bluetooth;

const linkOf = (id: string): WebLink => {
  const link = links.get(id);
  if (!link) throw new AkanNativeError("NOT_FOUND", "the device is not connected");
  return link;
};

const base64 = (view: DataView) => bytesToBase64(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));

const pickWith =
  (api: WebBluetooth): BluetoothApi["pickDevice"] =>
  async ({ services, optionalServices }) => {
    try {
      const device = await api.requestDevice(
        services.length > 0
          ? { filters: services.map((service) => ({ services: [service] })), optionalServices }
          : { acceptAllDevices: true, optionalServices },
      );
      picked.set(device.id, device);
      return { id: device.id, name: device.name ?? null, rssi: null, services: [] } satisfies BluetoothDevice;
    } catch (error) {
      // Chrome gives a closed list and a computer without Bluetooth the same name, and only this text apart.
      if (errorName(error) === "NotFoundError" && /cancel/i.test(errorMessage(error))) return null;
      throw AkanNativeError.from(error);
    }
  };

const connect: BluetoothApi["connect"] = async ({ id, reconnect }) => {
  const device = picked.get(id);
  if (!device?.gatt) throw new AkanNativeError("NOT_FOUND", "choose the device with pickDevice first");
  const existing = links.get(id);
  const link =
    existing ??
    new WebLink(device, device.gatt, reconnect, {
      state: (state, services) => {
        if (state === "disconnected") links.delete(id);
        emitConnection?.({ id, state, services });
      },
      value: (service, characteristic, value) =>
        emitValues?.({ values: [{ id, service, characteristic, value: base64(value) }] }),
    });
  const up = link.up();
  if (!existing) {
    links.set(id, link);
    link.start();
  } else if (reconnect) link.link.keep();
  try {
    await up;
  } catch (error) {
    if (links.get(id) === link) links.delete(id);
    throw error;
  }
  return { name: device.name ?? null, services: link.services };
};

/** Absent where the browser has no Web Bluetooth, so isSupported("connect") is false there. */
const here = <T>(of: (api: WebBluetooth) => T): T | undefined => {
  const api = bluetooth();
  return api && of(api);
};

export const web = defineWebPlugin<BluetoothApi, BluetoothEvents>({
  methods: {
    getState: async (): Promise<{ state: BluetoothState }> => ({
      state: (await here(async (api) => ((await api.getAvailability()) ? "on" : "off"))) ?? "unsupported",
    }),
    get pickDevice() {
      return here(pickWith);
    },
    get connect() {
      return here(() => connect);
    },
    disconnect: async ({ id }) => {
      links.get(id)?.link.close();
      links.delete(id);
    },
    read: async ({ id, service, characteristic }) => ({
      value: base64(await linkOf(id).read(service, characteristic)),
    }),
    write: async ({ id, service, characteristic, value, response }, ctx?: { signal?: AbortSignal }) => {
      const bytes = new Uint8Array(base64ToBytes(value));
      await linkOf(id).write(service, characteristic, bytes, response, ctx?.signal);
    },
    subscribe: async ({ id, service, characteristic }) => await linkOf(id).subscribe(service, characteristic),
    unsubscribe: async ({ id, service, characteristic }) => await links.get(id)?.unsubscribe(service, characteristic),
  },
  events: {
    state: (emit) => {
      const api = bluetooth();
      const changed = () => void api?.getAvailability().then((on) => emit({ state: on ? "on" : "off" }));
      api?.addEventListener("availabilitychanged", changed);
      return () => api?.removeEventListener("availabilitychanged", changed);
    },
    connection: (emit) => {
      emitConnection = emit;
      return () => (emitConnection = null);
    },
    values: (emit) => {
      emitValues = emit;
      return () => (emitValues = null);
    },
  },
});
