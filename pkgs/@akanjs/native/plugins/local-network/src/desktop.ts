import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { browse, type DiscoveryEvents } from "./bonjour.ts";
import type { LocalNetworkApi, LocalNetworkEvents, PermissionState } from "./index.ts";

type Browse = (type: string, events: DiscoveryEvents) => () => void;

export const createDesktopLocalNetwork = (platform: NodeJS.Platform, look: Browse = browse) => {
  const access: PermissionState = platform === "darwin" ? "unknown" : "granted";
  const running = new Map<string, () => void>();
  const stop = (id: string) => {
    running.get(id)?.();
    running.delete(id);
  };
  return defineDesktopPlugin<Omit<LocalNetworkApi, "pickService">, LocalNetworkEvents>({
    id: "local-network",
    methods: {
      checkPermission: () => ({ access }),
      requestPermission: () => ({ access }),
      startDiscovery: ({ id, type }, ctx: DesktopContext) => {
        if (platform !== "darwin")
          throw new AkanNativeError("UNSUPPORTED", "this system's service discovery is not used yet");
        if (!ctx.localServices.includes(type))
          throw new AkanNativeError("NOT_ALLOWED", `the app's config does not name ${type} (localNetwork.services)`);
        if (running.has(id)) throw new AkanNativeError("INVALID_ARGS", "id is in use");
        const target = ctx.window === undefined ? undefined : { window: ctx.window };
        running.set(
          id,
          look(type, {
            onServices: (services) => ctx.emit("services", { id, services }, target),
            onError: ({ code, message }) => ctx.emit("discoveryError", { id, code, message }, target),
          }),
        );
        ctx.document?.own(() => stop(id));
      },
      stopDiscovery: ({ id }) => stop(id),
    },
    events: {
      services: () => () => {},
      discoveryError: () => () => {},
    },
  });
};

export default createDesktopLocalNetwork(process.platform);
