import { definePlugin } from "../../../packages/core/src/index.ts";
import { web } from "./web.ts";

/**
 * "unknown": the system asks by itself at the first connection and tells no app what the user answered (iOS, macOS, a
 * browser without the permission). "prompt-with-rationale" is Android's: refused once, so explain before asking again.
 */
export type PermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale" | "unknown";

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
}

export const localNetwork = definePlugin<LocalNetworkApi>("local-network", {
  methods: ["checkPermission", "requestPermission"],
  web,
});
