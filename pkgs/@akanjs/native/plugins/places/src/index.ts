import { definePlugin } from "../../../packages/core/src/index.ts";

export interface Place {
  /** Your own name for it. */
  id: string;
  latitude: number;
  longitude: number;
  /** Meters, 100 at least: a phone tells no smaller circle reliably. */
  radius: number;
}

export type PlaceEventKind = "enter" | "leave";

export interface PlaceEvent {
  id: string;
  event: PlaceEventKind;
  /** When the phone noticed, ms since the Unix epoch. Minutes after it happened, on Android up to half an hour. */
  at: number;
  /** It happened earlier, and nothing could take it then. */
  late?: boolean;
}

/**
 * "while-in-use": allowed on the screen only, which is too little here. Asked again, the phone offers "always".
 * "denied" also covers an approximate location on Android, which knows no places.
 */
export type PlacesPermissionState = "prompt" | "while-in-use" | "always" | "denied";

export interface PlacesPermission {
  location: PlacesPermissionState;
}

/**
 * Tells when the phone comes to a place or leaves it, also while the app is not running: the `place` handler of the
 * app's background.ts. A place the phone is in already when it is set is entered then.
 */
export interface PlacesApi {
  checkPermission(): Promise<PlacesPermission>;
  /**
   * The next step of two: "while in use" first, then "always". Say on your own screen why before the second. iOS asks
   * it once, Android opens the app's page in the settings.
   */
  requestPermission(): Promise<PlacesPermission>;
  /** Watches these and no others, at most 20. Rejects with PERMISSION_DENIED unless the permission is "always". */
  set(args: { places: Place[] }): Promise<void>;
  list(): Promise<{ places: Place[] }>;
}

export interface PlacesEvents {
  /** For the page on the screen, and what no handler could take before. */
  place: PlaceEvent;
}

export const places = definePlugin<PlacesApi, PlacesEvents>("places", {
  methods: ["checkPermission", "requestPermission", "set", "list"],
  events: ["place"],
});
