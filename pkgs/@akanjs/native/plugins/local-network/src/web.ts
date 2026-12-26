import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { LocalNetworkApi, PermissionState } from "./index.ts";

async function access(): Promise<PermissionState> {
  try {
    // Only Chromium has it; a browser that does not throws a TypeError for the name.
    const status = await navigator.permissions.query({ name: "local-network" as PermissionName });
    return status.state;
  } catch {
    return "unknown";
  }
}

export const web = defineWebPlugin<LocalNetworkApi>({
  methods: {
    checkPermission: async () => ({ access: await access() }),
    requestPermission: async () => ({ access: await access() }),
  },
});
