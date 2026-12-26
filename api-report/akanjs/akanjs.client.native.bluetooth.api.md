# `akanjs/client/native/bluetooth`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface BluetoothApi {
    getState(): Promise<{
        state: BluetoothState;
    }>;
    pickDevice(options: {
        services: string[];
        optionalServices: string[];
    }): Promise<BluetoothDevice | null>;
    startScan(options: {
        services: string[];
    }): Promise<void>;
    stopScan(): Promise<void>;
    connect(options: {
        id: string;
        reconnect: boolean;
        bond: boolean;
    }): Promise<{
        name: null | string;
        services: BluetoothService[];
    }>;
    disconnect(options: {
        id: string;
    }): Promise<void>;
    read(options: CharacteristicAddress): Promise<{
        value: string;
    }>;
    write(options: CharacteristicAddress & {
        value: string;
        response?: boolean;
    }): Promise<void>;
    subscribe(options: CharacteristicAddress): Promise<void>;
    unsubscribe(options: CharacteristicAddress): Promise<void>;
}

export interface BluetoothCharacteristic {
    uuid: string;
    properties: CharacteristicProperty[];
}

export interface BluetoothConnection {
    readonly id: string;
    readonly name: null | string;
    readonly services: BluetoothService[];
    read(service: string, characteristic: string): Promise<DataView>;
    write(service: string, characteristic: string, value: ArrayBuffer | ArrayBufferView, options?: WriteOptions): Promise<void>;
    subscribe(service: string, characteristic: string, onValue: (value: DataView) => void): Promise<() => void>;
    onState(onState: (state: ConnectionState) => void): () => void;
    disconnect(): Promise<void>;
}

export interface BluetoothDevice {
    id: string;
    name: null | string;
    rssi: null | number;
    services: string[];
}

export interface BluetoothEvents {
    state: {
        state: BluetoothState;
    };
    devices: {
        devices: BluetoothDevice[];
    };
    scanError: {
        code: ErrorCode;
        message: string;
    };
    connection: {
        id: string;
        state: "connected" | "disconnected" | "reconnecting";
        services: BluetoothService[];
    };
    values: {
        values: {
            id: string;
            service: string;
            characteristic: string;
            value: string;
        }[];
    };
}

export interface BluetoothService {
    uuid: string;
    characteristics: BluetoothCharacteristic[];
}

export type BluetoothState = "denied" | "off" | "on" | "prompt" | "unsupported";

export interface CharacteristicAddress {
    id: string;
    service: string;
    characteristic: string;
}

export type CharacteristicProperty = "indicate" | "notify" | "read" | "write" | "writeWithoutResponse";

export interface ConnectOptions {
    reconnect?: boolean;
    bond?: boolean;
    signal?: AbortSignal;
}

export type ConnectionState = "connected" | "disconnected" | "reconnecting";

export interface PickDeviceOptions {
    services?: string[];
    optionalServices?: string[];
}

export interface ScanOptions {
    services?: string[];
    onError?: (error: AkanNativeError) => void;
}

export interface WriteOptions {
    response?: boolean;
    signal?: AbortSignal;
}

export declare const bluetooth: import("akanjs/client/native.ts").Plugin<BluetoothApi, BluetoothEvents>;

export declare const connectDevice: (id: string, options?: ConnectOptions) => Promise<BluetoothConnection>;

export declare function pickDevice(options?: PickDeviceOptions): Promise<BluetoothDevice | null>;

export declare const scanDevices: (options: ScanOptions, onDevices: (devices: BluetoothDevice[]) => void) => (() => void);
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
declare const ERROR_CODES: readonly [
    "UNSUPPORTED",
    "PERMISSION_DENIED",
    "CANCELLED",
    "TIMEOUT",
    "INVALID_ARGS",
    "NOT_FOUND",
    "NOT_ALLOWED",
    "INTERNAL"
];

type ErrorCode = (typeof CONTRACT_ERROR_CODES)[number];
```
