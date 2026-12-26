import type { CharacteristicProperty } from "./index.ts";

// The part of Web Bluetooth used here (https://bluetooth.spec.whatwg.org), which TypeScript's DOM types leave out.

export interface WebCharacteristic extends EventTarget {
  readonly uuid: string;
  readonly properties: Readonly<Record<CharacteristicProperty, boolean>>;
  readonly value?: DataView;
  readValue(): Promise<DataView>;
  writeValueWithResponse(value: BufferSource): Promise<void>;
  writeValueWithoutResponse(value: BufferSource): Promise<void>;
  startNotifications(): Promise<WebCharacteristic>;
  stopNotifications(): Promise<WebCharacteristic>;
}

export interface WebService {
  readonly uuid: string;
  getCharacteristics(): Promise<WebCharacteristic[]>;
}

export interface WebServer {
  readonly connected: boolean;
  connect(): Promise<WebServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebService[]>;
}

export interface WebDevice extends EventTarget {
  readonly id: string;
  readonly name?: string;
  readonly gatt?: WebServer;
}

export interface WebBluetooth extends EventTarget {
  getAvailability(): Promise<boolean>;
  requestDevice(
    options:
      | { filters: { services: string[] }[]; optionalServices: string[] }
      | { acceptAllDevices: true; optionalServices: string[] },
  ): Promise<WebDevice>;
}
