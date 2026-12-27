# `akanjs/client/native/bluetooth-background`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface BluetoothBackgroundApi {
    keep(options: {
        id: string;
        title: string;
        subscribe: KeptCharacteristic[];
    }): Promise<void>;
    release(options: {
        id: string;
    }): Promise<void>;
    list(): Promise<{
        devices: KeptDevice[];
    }>;
}

export interface BluetoothBackgroundEvents {
    device: {
        id: string;
        name: null | string;
        connected: boolean;
        values: {
            service: string;
            characteristic: string;
            value: string;
            at: number;
        }[];
        lost: number;
    };
}

export interface KeepDeviceOptions {
    title: string;
    subscribe: KeptCharacteristic[];
}

export interface KeptCharacteristic {
    service: string;
    characteristic: string;
}

export interface KeptDevice {
    id: string;
    name: null | string;
    title: string;
    connected: boolean;
}

export interface KeptDeviceEvent {
    id: string;
    name: null | string;
    connected: boolean;
    values: KeptValue[];
    lost: number;
}

export interface KeptValue extends KeptCharacteristic {
    value: DataView;
    at: number;
}

export declare const bluetoothBackground: import("akanjs/client/native.ts").Plugin<BluetoothBackgroundApi, BluetoothBackgroundEvents>;

export declare const keepDevice: (id: string, { title, subscribe }: KeepDeviceOptions) => Promise<void>;

/** @internal */
export declare const keptDeviceEvent: (event: BluetoothBackgroundEvents["device"]) => KeptDeviceEvent;

export declare const keptDevices: () => Promise<KeptDevice[]>;

export declare const onKeptDevice: (heard: (event: KeptDeviceEvent) => void) => (() => void);

export declare const releaseDevice: (id: string) => Promise<void>;

/** @internal */
export declare const toldDeviceEvent: (event: KeptDeviceEvent) => BluetoothBackgroundEvents["device"];
```
