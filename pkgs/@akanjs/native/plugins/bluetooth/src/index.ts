import { type AkanNativeError, definePlugin, type ErrorCode } from "../../../packages/core/src/index.ts";
import { type BluetoothConnection, type ConnectOptions, DeviceConnections } from "./connection.ts";
import { DeviceScans } from "./scan.ts";
import { fullUuids } from "./uuid.ts";
import { web } from "./web.ts";

export type { BluetoothConnection, ConnectionState, ConnectOptions, WriteOptions } from "./connection.ts";

/**
 * - on, off: Bluetooth of the phone or computer.
 * - prompt: the person was not asked yet. scanDevices and connectDevice ask.
 * - denied: the person refused, and changes it in the system's settings only.
 * - unsupported: no Bluetooth LE here: the iOS Simulator, Safari, Firefox.
 */
export type BluetoothState = "on" | "off" | "prompt" | "denied" | "unsupported";

export interface BluetoothDevice {
  /** For connectDevice, in this app on this phone or computer only. It is not an identity to store on a server. */
  id: string;
  name: string | null;
  /** The signal's strength in dBm: about -40 beside the phone, -90 at the edge of its reach. null in a browser. */
  rssi: number | null;
  /** What the device announces, as in "180d". It may have more once connected. */
  services: string[];
}

export type CharacteristicProperty = "read" | "write" | "writeWithoutResponse" | "notify" | "indicate";

export interface BluetoothCharacteristic {
  uuid: string;
  properties: CharacteristicProperty[];
}

export interface BluetoothService {
  uuid: string;
  characteristics: BluetoothCharacteristic[];
}

export interface CharacteristicAddress {
  id: string;
  service: string;
  characteristic: string;
}

/** The calls the exported functions make. UUIDs cross whole ("0000180d-0000-…"), values as base64. */
export interface BluetoothApi {
  getState(): Promise<{ state: BluetoothState }>;
  pickDevice(options: { services: string[]; optionalServices: string[] }): Promise<BluetoothDevice | null>;
  /** One scan runs at a time: a second call changes what it looks for. */
  startScan(options: { services: string[] }): Promise<void>;
  stopScan(): Promise<void>;
  connect(options: {
    id: string;
    reconnect: boolean;
    bond: boolean;
  }): Promise<{ name: string | null; services: BluetoothService[] }>;
  disconnect(options: { id: string }): Promise<void>;
  read(options: CharacteristicAddress): Promise<{ value: string }>;
  write(options: CharacteristicAddress & { value: string; response?: boolean }): Promise<void>;
  subscribe(options: CharacteristicAddress): Promise<void>;
  unsubscribe(options: CharacteristicAddress): Promise<void>;
}

/** Only `devices` is merged: each one holds the whole list. Of `values` and `connection` every one arrives, in order. */
export interface BluetoothEvents {
  state: { state: BluetoothState };
  devices: { devices: BluetoothDevice[] };
  scanError: { code: ErrorCode; message: string };
  connection: { id: string; state: "connected" | "reconnecting" | "disconnected"; services: BluetoothService[] };
  values: { values: { id: string; service: string; characteristic: string; value: string }[] };
}

export const bluetooth = definePlugin<BluetoothApi, BluetoothEvents>("bluetooth", {
  methods: [
    "getState",
    "pickDevice",
    "startScan",
    "stopScan",
    "connect",
    "disconnect",
    "read",
    "write",
    "subscribe",
    "unsubscribe",
  ],
  events: ["state", "devices", "scanError", "connection", "values"],
  web,
});

const scans = new DeviceScans(bluetooth);
const connections = new DeviceConnections(bluetooth);

export interface ScanOptions {
  /** Only devices that announce one of these, as in "180d". Left out: every device in reach. */
  services?: string[];
  /** PERMISSION_DENIED: the person refused. UNSUPPORTED: a browser, or no Bluetooth LE here. The scan is over then. */
  onError?: (error: AkanNativeError) => void;
}

/**
 * Calls `onDevices` with every device in reach, the first found first, each time one comes, goes or changes, at most
 * ten times a second, until the returned function is called. A device not heard for 30 seconds leaves the list. Asks for
 * the permission first when it was never asked. While Bluetooth is off nothing is found, and it goes on once it is on.
 */
export const scanDevices = (options: ScanOptions, onDevices: (devices: BluetoothDevice[]) => void): (() => void) =>
  scans.add(options, onDevices);

export interface PickDeviceOptions {
  /** Offer devices that announce one of these. Left out: every device in reach. */
  services?: string[];
  /** Further services the page will use: a browser refuses every one that is named in neither list. */
  optionalServices?: string[];
}

/**
 * The browser's own list, from a click handler; null when the person closed it. UNSUPPORTED in an app, which draws its
 * own list with scanDevices.
 */
export async function pickDevice(options: PickDeviceOptions = {}): Promise<BluetoothDevice | null> {
  return await bluetooth.pickDevice({
    services: fullUuids(options.services),
    optionalServices: fullUuids(options.optionalServices, "optionalServices"),
  });
}

/**
 * Connects to a device of scanDevices or pickDevice, or to an id the app kept from an earlier start (not in a browser).
 * Rejects NOT_FOUND after 30 seconds without the device, or at once while Bluetooth is off.
 */
export const connectDevice = (id: string, options: ConnectOptions = {}): Promise<BluetoothConnection> =>
  connections.connect(id, options);
