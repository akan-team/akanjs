// localNetwork (docs/plugins.md local-network): what an app declares to reach the devices on the network it is on.

import type { LocalNetworkConfig } from "../config.ts";

/** Google asks that an app with an older target leaves it out: it holds the permission implicitly. */
const ASKED_FROM_TARGET = 37;

/** RFC 6335: a name of 1 to 15 letters, digits and "-", one letter at least. */
const SERVICE_TYPE = /^_(?=[a-z\d-]{1,15}\.)(?=[\d-]*[a-z])[a-z\d]+(?:-[a-z\d]+)*\._(?:tcp|udp)$/i;

/** What the Android plugin reads the types from (SERVICES_META in LocalNetworkPlugin.kt). */
const LOCAL_SERVICES_META = "com.akanjs.local.services";

export function localNetworkProblems(config: LocalNetworkConfig | undefined): string[] {
  if (config === undefined) return [];
  if (!config || typeof config !== "object" || Array.isArray(config))
    return ["localNetwork must be an object like { access: true }"];
  const problems: string[] = [];
  if (config.access !== undefined && typeof config.access !== "boolean")
    problems.push(`localNetwork.access must be true or false (got ${JSON.stringify(config.access)})`);
  if (config.services !== undefined && !Array.isArray(config.services))
    problems.push('localNetwork.services must be a list like ["_ipp._tcp"]');
  else
    for (const type of config.services ?? [])
      if (typeof type !== "string" || !SERVICE_TYPE.test(type))
        problems.push(`localNetwork.services: ${JSON.stringify(type)} is not a service type like "_ipp._tcp"`);
  return problems;
}

export function localNetworkPlist(
  config: LocalNetworkConfig | undefined,
  appName: string,
): Record<string, string | string[]> {
  const services = config?.services ?? [];
  if (!config?.access && !services.length) return {};
  return {
    NSLocalNetworkUsageDescription: `${appName} requires access to the local network to connect to devices near you.`,
    ...(services.length ? { NSBonjourServices: services } : {}),
  };
}

/** CHANGE_WIFI_MULTICAST_STATE is granted without a question: Android 12 and older hear no answer without its lock. */
export function localNetworkPermissions(config: LocalNetworkConfig | undefined, targetSdk: number): string[] {
  return [
    ...(config?.access && targetSdk >= ASKED_FROM_TARGET ? ["android.permission.ACCESS_LOCAL_NETWORK"] : []),
    ...(config?.services?.length ? ["android.permission.CHANGE_WIFI_MULTICAST_STATE"] : []),
  ];
}

export function localServicesMeta(config: LocalNetworkConfig | undefined): string[] {
  const services = config?.services ?? [];
  return services.length
    ? [`<meta-data android:name="${LOCAL_SERVICES_META}" android:value="${services.join(",")}" />`]
    : [];
}
