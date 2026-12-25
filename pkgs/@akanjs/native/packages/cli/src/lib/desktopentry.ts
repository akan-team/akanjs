import { isOneOf } from "../../../core/src/args.ts";
import { DESKTOP_OSES, type DesktopOs } from "../../../core/src/boot.ts";
import type { DesktopEntry, PluginManifest } from "./project.ts";

type Desktop = PluginManifest["desktop"];

export const isPerOs = (desktop: unknown): desktop is Partial<Record<DesktopOs, DesktopEntry>> =>
  typeof desktop === "object" && desktop !== null && DESKTOP_OSES.some((os) => os in desktop);

const entryOn = (desktop: Desktop, os: DesktopOs): DesktopEntry =>
  (isPerOs(desktop) ? desktop[os] : (desktop as DesktopEntry | undefined)) ?? null;

export const desktopEntry = (manifest: PluginManifest, os: DesktopOs): DesktopEntry => entryOn(manifest.desktop, os);

export const desktopEntries = (manifest: PluginManifest): DesktopEntry[] => [
  ...new Set(DESKTOP_OSES.map((os) => entryOn(manifest.desktop, os))),
];

export function desktopEntryProblems(manifest: PluginManifest): string[] {
  const names = (list: unknown, declared: readonly string[]) =>
    Array.isArray(list) && list.every((name) => typeof name === "string" && declared.includes(name));
  return desktopEntries(manifest).flatMap((entry) => {
    if (typeof entry !== "object" || entry?.unsupported === undefined) return [];
    const declared = entry.methods ?? manifest.methods;
    const lists: unknown = entry.unsupported;
    const valid =
      typeof lists === "object" &&
      lists !== null &&
      !Array.isArray(lists) &&
      Object.entries(lists).every(([os, list]) => isOneOf(DESKTOP_OSES, os) && names(list, declared));
    return valid ? [] : ["desktop.unsupported must map macos, windows or linux to methods of its desktop entry"];
  });
}
