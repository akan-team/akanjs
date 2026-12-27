// What every akanjs page may call: routing, lifecycle, links, storage, the device facts the runtime reads, the system
// sheet useCamera asks camera-or-library with, and the splash the CSR runtime hides once the first page is drawn.
/** @internal */
export const BASE_PLUGINS = [
  "app",
  "app-state",
  "browser",
  "opener",
  "auth-session",
  "device",
  "dialog",
  "keyboard",
  "preferences",
  "secure-storage",
  "haptics",
  "splash-screen",
] as const;

export const SINGLE_INSTANCE = "single-instance";
const DOCUMENTS = "documents";

/** @internal */
export interface AppFeatures {
  deepLinkSchemes: boolean;
  desktopServer: boolean;
  updates: boolean;
  widgets: boolean;
  liveActivities: boolean;
  localNetwork: boolean;
  health?: boolean;
  incoming?: boolean;
  /** Files a person opens with the app (incoming.documents). */
  documents?: boolean;
  /** The app icon's shortcuts, those the page sets among them. */
  shortcuts?: boolean;
}

// deepLinks: Windows and Linux open a link, a file or a shortcut by starting the app again; without the hand-over it runs as a second app
// and the instance whose auth-session start() waits for the callback never hears it.
export const SINGLE_INSTANCE_WARNINGS = {
  deepLinks: (os: string) =>
    `deepLinks.schemes on ${os} need the single-instance plugin: without it every link starts another copy of the app`,
  documents: (os: string) =>
    `incoming.documents on ${os} need the single-instance plugin: without it every file opens another copy of the app`,
  shortcuts: (os: string) =>
    `shortcuts on ${os} need the single-instance plugin: without it every shortcut starts another copy of the app`,
  desktopServer: () =>
    "desktop.server without the single-instance plugin: every launch starts another server on the same data",
} as const;

export const singleInstanceNeeds = (
  features: Pick<AppFeatures, "deepLinkSchemes" | "desktopServer" | "documents" | "shortcuts">,
) =>
  (["deepLinks", "documents", "shortcuts", "desktopServer"] as const).filter((need) =>
    need === "deepLinks" ? features.deepLinkSchemes : features[need],
  );

/** @internal */
export function appPlugins(
  features: AppFeatures,
  permissionPlugins: readonly string[],
  listed: readonly string[],
): string[] {
  const needs = singleInstanceNeeds(features);
  return [
    ...new Set([
      ...BASE_PLUGINS,
      ...(needs.some((need) => need !== "desktopServer") ? [SINGLE_INSTANCE] : []),
      ...permissionPlugins,
      ...(needs.includes("desktopServer") ? [SINGLE_INSTANCE] : []),
      ...(features.updates ? ["updates"] : []),
      ...(features.widgets ? ["widget"] : []),
      ...(features.liveActivities ? ["live-activity"] : []),
      ...(features.localNetwork ? ["local-network"] : []),
      // Before incoming, which hands it the file the app is started with.
      ...(features.documents || listed.includes(DOCUMENTS) ? ["account", DOCUMENTS] : []),
      ...(features.health ? ["health"] : []),
      ...(features.incoming ? ["account", "incoming"] : []),
      ...(features.shortcuts ? ["account", "shortcuts"] : []),
      ...listed,
    ]),
  ];
}
