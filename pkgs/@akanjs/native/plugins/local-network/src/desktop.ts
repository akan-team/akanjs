import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import type { LocalNetworkApi, PermissionState } from "./index.ts";

export const createDesktopLocalNetwork = (platform: NodeJS.Platform) => {
  const access: PermissionState = platform === "darwin" ? "unknown" : "granted";
  return defineDesktopPlugin<LocalNetworkApi>({
    id: "local-network",
    methods: {
      checkPermission: () => ({ access }),
      requestPermission: () => ({ access }),
    },
  });
};

export default createDesktopLocalNetwork(process.platform);
