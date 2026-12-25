import type { NativeLockReport } from "@akanjs/devkit/mobile";
import type { AddedNativeLibrary } from "./native.runner";

const counted = (entries: { name: string; libraries: number }[]) =>
  entries.map(({ name, libraries }) => `${name} (${libraries})`).join(", ");

const brought = (entries: { name: string; libraries: string[] }[]) =>
  entries
    .map(
      ({ name, libraries: [first = "", ...more] }) =>
        `${name} (${first}${more.length ? ` and ${more.length} more` : ""})`,
    )
    .join(", ");

/** What `akan lock-native` says: one line on the lock, then what the app takes on. */
export const nativeLockLines = (report: NativeLockReport, appName: string) => {
  const { state, libraries, bytes, hosts, added, removed, changed, raised, licenses, unlicensed } = report;
  const { vulnerabilities } = report;
  const file = `apps/${appName}/native/native.lock.json`;
  if (state === "unneeded")
    return { summary: `${appName} needs no lock: its plugins bring no libraries beyond akanjs's own`, details: [] };
  if (state === "removed") return { summary: `${file} removed: no plugin needs it any more`, details: [] };
  const from = hosts.map(({ host, libraries: count }) => `, ${count} of them from ${host}`).join("");
  const size = `${libraries} libraries, ${(bytes / 1e6).toFixed(1)} MB${from}`;
  const summary = {
    current: `${file} is up to date: ${size}`,
    written: `${file} written: ${size}`,
    outdated: `${file} does not fit the plugins, which bring ${size}`,
  }[state];
  const rows: [string, string][] = [
    ["added", state === "current" || added.length === libraries ? "" : added.join(", ")],
    ["removed", removed.join(", ")],
    ["changed", changed.join(", ")],
    ["new permissions", brought(report.permissions)],
    ["other apps can now reach", brought(report.exposes)],
    ["a phone must now have", brought(report.features)],
    ["newer than akanjs's own", raised.map(({ library, from: old, to }) => `${library} ${old} -> ${to}`).join(", ")],
    ["licences", counted(licenses)],
    ["no licence named", unlicensed.join(", ")],
  ];
  const known = vulnerabilities?.map(
    ({ library, id, summary: what, fixedIn }) =>
      `  known vulnerability: ${library} ${id} ${what}${fixedIn ? ` (fixed in ${fixedIn})` : ""}`,
  );
  const unasked = state === "outdated" ? [] : ["  known vulnerabilities: not checked, osv.dev did not answer"];
  return {
    summary,
    details: [...rows.filter(([, text]) => text).map(([name, text]) => `  ${name}: ${text}`), ...(known ?? unasked)],
  };
};

/** What `akan add-native-library` says: where the library is named, each app's lock, then who still lacks it. */
export const addedLibraryLines = (
  { folder, created, locks, waiting }: AddedNativeLibrary,
  library: string,
  plugin: string,
) => [
  `${folder}/native-plugin.json names ${library}`,
  ...(created ? [`  new plugin "${plugin}": write its calls in ${folder}/android and ${folder}/src/index.ts`] : []),
  ...locks.flatMap(({ appName, report }) => {
    const { summary, details } = nativeLockLines(report, appName);
    return [summary, ...details];
  }),
  ...waiting.map(
    (appName) =>
      `${appName} ships it once its native.plugins names "${plugin}"; then run \`akan lock-native ${appName}\``,
  ),
];
