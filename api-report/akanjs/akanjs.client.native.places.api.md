# `akanjs/client/native/places`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Place {
    id: string;
    latitude: number;
    longitude: number;
    radius: number;
}

export interface PlaceEvent {
    id: string;
    event: PlaceEventKind;
    at: number;
    late?: boolean;
}

export type PlaceEventKind = "enter" | "leave";

export interface PlacesApi {
    checkPermission(): Promise<PlacesPermission>;
    requestPermission(): Promise<PlacesPermission>;
    set(args: {
        places: Place[];
    }): Promise<void>;
    list(): Promise<{
        places: Place[];
    }>;
}

export interface PlacesEvents {
    place: PlaceEvent;
}

export interface PlacesPermission {
    location: PlacesPermissionState;
    precise: boolean | null;
    always: PlacesPermissionState;
}

export type PlacesPermissionState = "denied" | "granted" | "prompt" | "prompt-with-rationale";

export declare const places: import("akanjs/client/native.ts").Plugin<PlacesApi, PlacesEvents>;
```
