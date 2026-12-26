// Deep links on Windows and Linux (plugins.md D6). macOS knows the app's schemes from Info.plist
// and hands links to the running app (TAO Event::Opened). Windows and Linux start the executable
// with the link as its argument instead:
// - The schemes are registered for the current user at every start, so they follow the executable
//   (the Windows uninstaller removes those still opening it): Windows HKCU\Software\Classes\<scheme>
//   with shell\open\command `"<exe>" "%1"`,
//   Linux a hidden <app id>.desktop in $XDG_DATA_HOME/applications with x-scheme-handler MIME
//   types, made the default in $XDG_CONFIG_HOME/mimeapps.list. As tauri-plugins-workspace
//   deep-link's register() does (plugins/deep-link/src/lib.rs), without xdg-mime. The shell names
//   its window after the app id (lib.rs), so a dock takes this entry's name and icon for it.
//   That file is also where install.sh puts the app's launcher entry (CLI-9, linux-install.ts): one
//   with INSTALLED_MARKER is written back visible, or starting the app would take it off the menu.
//   An update replaces the app folder alone, so an installed app without schemes writes its entry
//   too: the name and the icon a release changed reach the menu no other way.
// - A cold start's link is in process.argv; a link while the app runs starts a second process,
//   which single-instance hands over (DesktopContext.openUrls). Only a single argument that is a
//   URL of one of the app's schemes counts as a link (the same rule as deep-link's
//   handle_cli_arguments): other command lines stay command lines.

import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { FileType } from "../../core/src/fileTypes.ts";
import type { ListedShortcut } from "../../core/src/shortcuts.ts";
import {
  entryMimeTypes,
  keepOpeners,
  mimePackage,
  progId,
  type Runner,
  tellExplorer,
  typeKey,
  typeMark,
  typeValues,
} from "./fileTypes.ts";
import { appLauncher } from "./relaunch.ts";
import { entryActions } from "./shortcuts.ts";

type Env = Record<string, string | undefined>;

const run: Runner = async (argv) => {
  const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { code, stdout };
};

/** The links in a launch's arguments (without the executable): one argument, of an app scheme. */
export function linkArguments(args: readonly string[], schemes: readonly string[]): string[] {
  if (args.length !== 1) return [];
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(args[0]!)?.[1]?.toLowerCase();
  return scheme && schemes.includes(scheme) ? [args[0]!] : [];
}

/**
 * Exec= of a desktop entry: the path quoted with the characters the spec reserves escaped, then every backslash
 * doubled, as in any string value (GLib drops an Exec without that), and a literal % as %%.
 */
export function desktopExec(exe: string, argument = "%u"): string {
  const quoted = exe.replace(/[\\"`$]/g, (c) => `\\${c}`);
  return `"${quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%")}" ${argument}`;
}

/** What marks the launcher entry install.sh wrote (packages/cli/src/platforms/linux-install.ts). */
export const INSTALLED_MARKER = "X-AkanNative-Installed=true";

/**
 * `categories`: the entry is install.sh's launcher entry, and stays one with these Categories. Only such a one has
 * `shortcuts`: the others are in no menu.
 */
export function desktopEntry(
  name: string,
  exe: string,
  schemes: readonly string[],
  {
    id,
    icon = false,
    categories,
    types = [],
    shortcuts = [],
  }: {
    id?: string;
    icon?: boolean;
    categories?: string;
    types?: readonly FileType[];
    shortcuts?: readonly ListedShortcut[];
  } = {},
): string {
  const mimeTypes = entryMimeTypes(schemes, types);
  const actions = entryActions(categories === undefined ? [] : shortcuts, (argument) => desktopExec(exe, argument));
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name.replace(/[\r\n]/g, " ")}`,
    `Exec=${desktopExec(exe)}`,
    ...(id && icon ? [`Icon=${id}`] : []),
    ...(id ? [`StartupWMClass=${id}`] : []),
    "Terminal=false",
    // A link handler, not a launcher entry: the app's package (CLI-9) brings the visible one.
    ...(categories === undefined ? ["NoDisplay=true"] : [`Categories=${categories}`]),
    ...(mimeTypes ? [`MimeType=${mimeTypes}`] : []),
    ...actions.key,
    ...(categories === undefined ? [] : [INSTALLED_MARKER]),
    ...actions.groups,
    "",
  ].join("\n");
}

/**
 * The launcher entry of a .deb, in /usr/share/applications. It is not `<app id>.desktop`: a desktop looks for that name
 * in the person's folder first, where an AppImage that ran leaves a hidden one, and the package would be in no menu.
 */
export const packageEntry = (id: string): string => `${id}.deb.desktop`;

/** The entry at `path` when install.sh made it: its Categories, and whether it starts `exe`; null for any other. */
function launcherEntry(path: string, exe: string): { categories: string; startsExe: boolean } | null {
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  if (!lines.includes(INSTALLED_MARKER)) return null;
  return {
    categories: lines.find((line) => line.startsWith("Categories="))?.slice("Categories=".length) ?? "Utility;",
    startsExe: lines.includes(`Exec=${desktopExec(exe)}`),
  };
}

/** mimeapps.list with `x-scheme-handler/<scheme>=<desktop file>` set in [Default Applications]. */
export function withDefaults(list: string, desktopFile: string, schemes: readonly string[]): string {
  const lines = list.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let start = lines.findIndex((l) => l.trim() === "[Default Applications]");
  if (start < 0) {
    if (lines.length) lines.push("");
    lines.push("[Default Applications]");
    start = lines.length - 1;
  }
  let end = lines.findIndex((l, i) => i > start && l.trim().startsWith("["));
  if (end < 0) end = lines.length;
  for (const scheme of schemes) {
    const key = `x-scheme-handler/${scheme}`;
    const at = lines.findIndex((l, i) => i > start && i < end && l.split("=")[0]!.trim() === key);
    if (at >= 0) lines[at] = `${key}=${desktopFile};`;
    else lines.splice(end++, 0, `${key}=${desktopFile};`);
  }
  return `${lines.join("\n")}\n`;
}

/** The desktop file mimeapps.list sets for a scheme's links, or undefined. */
function defaultOf(list: string, scheme: string): string | undefined {
  const [, afterHeader = ""] = list.split(/^\[Default Applications\]\s*$/m);
  const [defaults = ""] = afterHeader.split(/^\[/m);
  for (const line of defaults.split("\n")) {
    const [key = "", value = ""] = line.split("=", 2);
    if (key.trim() === `x-scheme-handler/${scheme}`) return value.split(";", 1)[0]?.trim();
  }
  return undefined;
}

const xdg = (value: string | undefined, fallback: string) => (value?.startsWith("/") ? value : fallback);

/** What this app keeps in the user's own folders for its launcher entry and its links. */
function userFiles(id: string, env: Env, home: string) {
  const dataHome = xdg(env.XDG_DATA_HOME, join(home, ".local", "share"));
  const theme = join(dataHome, "icons", "hicolor");
  return {
    applications: join(dataHome, "applications"),
    file: `${id}.desktop`,
    theme,
    icon: join(theme, "256x256", "apps", `${id}.png`),
    defaults: join(xdg(env.XDG_CONFIG_HOME, join(home, ".config")), "mimeapps.list"),
    mime: join(dataHome, "mime"),
    mimeTypes: join(dataHome, "mime", "packages", `${id}.xml`),
  };
}

function writeIfChanged(path: string, text: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return true;
}

/** Copies the app's icon into the user's hicolor theme as <app id>.png; false without one. */
function installIcon(theme: string, target: string, icon: string | undefined): boolean {
  if (!icon || !existsSync(icon)) return false;
  const bytes = readFileSync(icon);
  if (existsSync(target) && readFileSync(target).equals(bytes)) return true;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
  // A running desktop keeps the icon it drew, and a cache in the folder its list of icons, until the folder is newer.
  const now = new Date();
  utimesSync(theme, now, now);
  return true;
}

async function registerLinux(
  app: { id: string; name: string },
  exe: string,
  schemes: readonly string[],
  {
    env,
    home,
    runner,
    icon,
    types,
    shortcuts,
  }: {
    env: Env;
    home: string;
    runner: Runner;
    icon?: string;
    types: readonly FileType[];
    shortcuts?: readonly ListedShortcut[];
  },
): Promise<void> {
  const { applications, file, theme, icon: target, defaults, mime, mimeTypes } = userFiles(app.id, env, home);
  const launcher = launcherEntry(join(applications, file), exe);
  if (!schemes.length && !types.length && !launcher?.startsExe) return;
  const entry = desktopEntry(app.name, exe, schemes, {
    id: app.id,
    icon: installIcon(theme, target, icon),
    categories: launcher?.categories,
    types,
    shortcuts,
  });
  const known = mimePackage(types);
  if (known && writeIfChanged(mimeTypes, known)) await runner(["update-mime-database", mime]).catch(() => undefined);
  const path = join(applications, file);
  const listed = existsSync(path) ? readFileSync(path, "utf8").split(/[\n=;]/) : [];
  const gained = entryMimeTypes([], types)
    .split(";")
    .filter((type) => type && !listed.includes(type));
  await keepOpeners(runner, file, gained, async () => {
    // The MIME cache of that folder (desktop-file-utils); the defaults of the links work without it.
    if (writeIfChanged(path, entry)) await runner(["update-desktop-database", applications]).catch(() => undefined);
  });
  if (schemes.length) {
    const list = existsSync(defaults) ? readFileSync(defaults, "utf8") : "";
    writeIfChanged(defaults, withDefaults(list, file, schemes));
  }
}

/**
 * An app from a .deb, started: what an AppImage or a plain folder of it left in the user's folder goes, and the links it
 * held come to the package. The entry install.sh made is an install of its own, which uninstall.sh removes.
 */
export async function claimForPackage(
  id: string,
  schemes: readonly string[],
  options: { platform?: NodeJS.Platform; env?: Env; home?: string; run?: Runner } = {},
): Promise<void> {
  if ((options.platform ?? process.platform) !== "linux") return;
  const { applications, file, icon, defaults, mime, mimeTypes } = userFiles(
    id,
    options.env ?? process.env,
    options.home ?? homedir(),
  );
  const entry = join(applications, file);
  const text = existsSync(entry) ? readFileSync(entry, "utf8").split(/\r?\n/) : [];
  if (text.includes(INSTALLED_MARKER)) return;
  if (text.includes("NoDisplay=true")) {
    rmSync(entry);
    rmSync(icon, { force: true });
    await (options.run ?? run)(["update-desktop-database", applications]).catch(() => undefined);
    if (existsSync(mimeTypes)) {
      rmSync(mimeTypes);
      await (options.run ?? run)(["update-mime-database", mime]).catch(() => undefined);
    }
  }
  const list = existsSync(defaults) ? readFileSync(defaults, "utf8") : "";
  const held = schemes.filter((scheme) => defaultOf(list, scheme) === file);
  if (held.length) writeIfChanged(defaults, withDefaults(list, packageEntry(id), held));
}

/** The value of a registry key's default (or named) value, or null. */
async function regValue(runner: Runner, key: string, name: string | null): Promise<string | null> {
  const { code, stdout } = await runner(["reg.exe", "query", key, ...(name === null ? ["/ve"] : ["/v", name])]);
  if (code !== 0) return null;
  // "    (Default)    REG_SZ    value" or "    URL Protocol    REG_SZ    "
  const line = stdout.split(/\r?\n/).find((l) => /\sREG_SZ(\s|$)/.test(l));
  return line ? line.replace(/^.*?\sREG_SZ\s{0,4}/, "") : null;
}

async function registerWindows(
  app: { id: string; name: string },
  exe: string,
  schemes: readonly string[],
  runner: Runner,
): Promise<void> {
  const command = `"${exe}" "%1"`;
  for (const scheme of schemes) {
    const key = `HKCU\\Software\\Classes\\${scheme}`;
    if ((await regValue(runner, `${key}\\shell\\open\\command`, null)) === command) continue;
    const values: [string, string | null, string][] = [
      [key, null, `URL:${app.name}`],
      [key, "URL Protocol", ""],
      [`${key}\\DefaultIcon`, null, `${exe},0`],
      [`${key}\\shell\\open\\command`, null, command],
    ];
    await addValues(runner, values);
  }
}

async function addValues(runner: Runner, values: readonly [string, string | null, string][]): Promise<void> {
  for (const [key, name, data] of values)
    await runner([
      "reg.exe",
      "add",
      key,
      ...(name === null ? ["/ve"] : ["/v", name]),
      "/t",
      "REG_SZ",
      "/d",
      data,
      "/f",
    ]);
}

/** Whether an app has this ending. A name whose app was removed leads nowhere, and Windows ignores it too. */
async function isOpened(runner: Runner, extension: string): Promise<boolean> {
  const opener = await regValue(runner, `HKEY_CLASSES_ROOT\\.${extension}`, null);
  //? reg.exe answers a missing default value with "(value not set)" in the system's language.
  if (!opener || opener.startsWith("(")) return false;
  return (await runner(["reg.exe", "query", `HKEY_CLASSES_ROOT\\${opener}`])).code === 0;
}

async function registerWindowsTypes(appId: string, exe: string, types: readonly FileType[], runner: Runner) {
  let told = true;
  for (const type of types) {
    const mark = typeMark(appId, exe, type);
    if ((await regValue(runner, mark[0], mark[1])) === mark[2]) continue;
    told = false;
    await addValues(runner, typeValues(appId, exe, type));
    for (const extension of type.own ? type.extensions : [])
      if (!(await isOpened(runner, extension)))
        await addValues(runner, [[typeKey(extension), null, progId(appId, type)]]);
    await addValues(runner, [mark]);
  }
  if (!told && process.platform === "win32") await tellExplorer();
}

/**
 * Makes this executable the current user's handler of the app's schemes and one of those that open its file types
 * (Windows, Linux), and brings the launcher entry install.sh made for it up to date (Linux). `icon`: a 256 px PNG the
 * Linux entry shows (resources/icon.png).
 */
export async function registerDeepLinks(
  app: { id: string; name: string },
  schemes: readonly string[],
  options: {
    exe?: string;
    platform?: NodeJS.Platform;
    env?: Env;
    home?: string;
    run?: Runner;
    icon?: string;
    types?: readonly FileType[];
    shortcuts?: readonly ListedShortcut[];
  } = {},
): Promise<void> {
  const platform = options.platform ?? process.platform;
  if (platform !== "linux" && platform !== "win32") return;
  const types = options.types ?? [];
  const env = options.env ?? process.env;
  const exe = options.exe ?? appLauncher(env);
  const runner = options.run ?? run;
  if (platform === "win32") {
    await registerWindows(app, exe, schemes, runner);
    await registerWindowsTypes(app.id, exe, types, runner);
  } else
    await registerLinux(app, exe, schemes, {
      env,
      home: options.home ?? homedir(),
      runner,
      icon: options.icon,
      types,
      shortcuts: options.shortcuts,
    });
}
