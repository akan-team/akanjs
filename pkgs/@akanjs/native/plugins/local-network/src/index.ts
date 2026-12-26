import { AkanNativeError, definePlugin, type ErrorCode } from "../../../packages/core/src/index.ts";
import { web } from "./web.ts";

/**
 * "unknown": the system asks by itself at the first connection and tells no app what the user answered (iOS, macOS, a
 * browser without the permission). "prompt-with-rationale" is Android's: refused once, so explain before asking again.
 */
export type PermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale" | "unknown";

/** What a device announces on the network with Bonjour (mDNS): a printer, a screen, the server in the shop. */
export interface LocalService {
  name: string;
  /** As in `localNetwork.services`: "_ipp._tcp". */
  type: string;
  /** What to connect to: "printer.local", or the first address where the system names no host (Android 15 and older). */
  host: string;
  port: number;
  /** IPv4 first. They change with the network, so look the service up again rather than keep them. */
  addresses: string[];
  /** The device's notes on the service, whose keys the type defines. */
  txt: Record<string, string>;
}

/**
 * Whether the app may reach other devices on the network it is on: a server in the shop, a printer, a camera.
 * - Android 17, for an app that targets it (`android.targetSdk: 37`): no connection to a local address works before the
 *   user allowed it, the page's own requests included; one made earlier waits until it times out. The app needs
 *   `localNetwork.access`, without which requestPermission rejects NOT_ALLOWED. On an older Android, or with an older
 *   target, "granted".
 * - iOS and macOS 15: the system asks at the first connection of native code (the http plugin, a carried server). The
 *   page's own requests need no answer there.
 * - Windows and Linux ask nothing: "granted". Browsers ask at the page's first request to a local address.
 */
export interface LocalNetworkApi {
  checkPermission(): Promise<{ access: PermissionState }>;
  /** Shows Android's question when the state is "prompt" or "prompt-with-rationale"; otherwise returns the state. */
  requestPermission(): Promise<{ access: PermissionState }>;
  /**
   * The system's own list of the devices that announce `type`; null when the user closed it. The app may connect to the
   * chosen one without the permission. Android only, with its Play system updates of 2026: elsewhere, and on a phone
   * without them, UNSUPPORTED, so show a list of your own with discoverServices.
   */
  pickService(options: { type: string }): Promise<LocalService | null>;
  /** What discoverServices calls: the lists arrive as `services` events with this `id`. */
  startDiscovery(options: { id: string; type: string }): Promise<void>;
  stopDiscovery(options: { id: string }): Promise<void>;
}

export interface LocalNetworkEvents {
  services: { id: string; services: LocalService[] };
  discoveryError: { id: string; code: ErrorCode; message: string };
}

export const localNetwork = definePlugin<LocalNetworkApi, LocalNetworkEvents>("local-network", {
  methods: ["checkPermission", "requestPermission", "pickService", "startDiscovery", "stopDiscovery"],
  events: ["services", "discoveryError"],
  web,
});

export interface DiscoverOptions {
  /**
   * NOT_ALLOWED: the app's config does not name the type (`localNetwork.services`). PERMISSION_DENIED: the user refused.
   * UNSUPPORTED: a browser, Windows, Linux.
   */
  onError?: (error: AkanNativeError) => void;
}

/**
 * Calls `onServices` with every device that announces `type` now, sorted by name, each time one comes, goes or changes,
 * until the returned function is called or the page leaves. Asks for the permission first when it was never asked. While
 * the app is in the background nothing is looked for.
 */
export function discoverServices(
  type: string,
  onServices: (services: LocalService[]) => void,
  { onError }: DiscoverOptions = {},
): () => void {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let stopped = false;
  const failed = (code: ErrorCode, message: string) => {
    if (!stopped) onError?.(new AkanNativeError(code, message));
  };
  const listeners = [
    localNetwork.listen("discoveryError", (event) => event.id === id && failed(event.code, event.message)),
    localNetwork.listen("services", (event) => event.id === id && onServices(event.services)),
  ];
  const started = localNetwork.startDiscovery({ id, type });
  started.catch((error: AkanNativeError) => failed(error.code, error.message));
  return () => {
    if (stopped) return;
    stopped = true;
    for (const stop of listeners) stop();
    started.then(() => localNetwork.stopDiscovery({ id })).catch(() => {});
  };
}
