// localNetwork (docs/plugins.md local-network): what an app declares to reach the devices on the network it is on.

import type { LocalNetworkConfig } from "../config.ts";

/** Google asks that an app with an older target leaves it out: it holds the permission implicitly. */
const ASKED_FROM_TARGET = 37;

export function localNetworkProblems(config: LocalNetworkConfig | undefined): string[] {
  if (config === undefined) return [];
  if (!config || typeof config !== "object" || Array.isArray(config))
    return ["localNetwork must be an object like { access: true }"];
  if (config.access !== undefined && typeof config.access !== "boolean")
    return [`localNetwork.access must be true or false (got ${JSON.stringify(config.access)})`];
  return [];
}

export function localNetworkPlist(config: LocalNetworkConfig | undefined, appName: string): Record<string, string> {
  if (!config?.access) return {};
  return {
    NSLocalNetworkUsageDescription: `${appName} requires access to the local network to connect to devices near you.`,
  };
}

export function localNetworkPermissions(config: LocalNetworkConfig | undefined, targetSdk: number): string[] {
  return config?.access && targetSdk >= ASKED_FROM_TARGET ? ["android.permission.ACCESS_LOCAL_NETWORK"] : [];
}
