// Files a person opens with the app on Windows and Linux (native.incoming.documents). As with links (deeplinks.ts), the
// app says at each start which types it opens, and the system starts it with the file's path. macOS reads the types
// from Info.plist and hands the files over as addresses.
// Neither takes a type from another app: this one joins the "open with" list, and the person chooses. On Linux that takes a
// line in the person's mimeapps.list (keepOpeners).

import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MIME } from "../../core/src/contract.ts";
import { type FileType, unusualExtensions } from "../../core/src/fileTypes.ts";

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

const pathOf = (argument: string, cwd: string) => {
  if (!/^file:/i.test(argument)) return resolve(cwd, argument);
  try {
    return fileURLToPath(argument);
  } catch {
    return null; // a host that is not this computer
  }
};

/** The files of a launch's arguments (without the executable) as file: URLs: every argument is one, or none is. */
export function fileArguments(args: readonly string[], cwd: string): string[] {
  const files = args.map((argument) => pathOf(argument, cwd)).filter((path) => path !== null && isFile(path));
  return files.length === args.length ? files.map((path) => pathToFileURL(path ?? "").href) : [];
}

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The value of a desktop entry's MimeType key. It takes no `image/*`, so a family is written out. */
export function entryMimeTypes(schemes: readonly string[], types: readonly FileType[]): string {
  const mimes = types.flatMap(({ mime, extensions }) =>
    mime.endsWith("/*") ? extensions.flatMap((extension) => MIME[extension] ?? []) : [mime],
  );
  return [...schemes.map((scheme) => `x-scheme-handler/${scheme}`), ...new Set(mimes)]
    .map((type) => `${type};`)
    .join("");
}

/** The shared MIME database's file on the types no system knows by itself, or null when the app has none. */
export function mimePackage(types: readonly FileType[]): string | null {
  const unknown = types
    .map((type) => ({ ...type, extensions: unusualExtensions(type) }))
    .filter(({ mime, extensions }) => extensions.length && !mime.endsWith("/*"));
  if (!unknown.length) return null;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">',
    ...unknown.map(
      ({ name, mime, extensions }) =>
        `  <mime-type type="${xml(mime)}"><comment>${xml(name)}</comment>${extensions.map((e) => `<glob pattern="*.${e}"/>`).join("")}</mime-type>`,
    ),
    "</mime-info>",
    "",
  ].join("\n");
}

export type Runner = (argv: string[]) => Promise<{ code: number; stdout: string }>;

/** The desktop file GLib opens a type with, null when none does or the system has no gio. */
async function openerOf(run: Runner, mime: string): Promise<string | null> {
  const answer = await run(["env", "LC_ALL=C", "gio", "mime", mime]).catch(() => null);
  return /^Default application for .*: (.+\.desktop)$/m.exec(answer?.stdout ?? "")?.[1] ?? null;
}

/**
 * Runs `register`, which adds `entry` to the apps of these types, and leaves each type with the app that opened it
 * before.
 */
export async function keepOpeners(run: Runner, entry: string, mimes: readonly string[], register: () => Promise<void>) {
  const before = await Promise.all(mimes.map(async (mime) => ({ mime, opener: await openerOf(run, mime) })));
  await register();
  //? GLib asks the person's folder before the system's, so an entry there becomes the default of each type that has no
  //? written one. gio writes down the app that was, as the file manager does for a choice of the person.
  for (const { mime, opener } of before)
    if (opener && opener !== entry && (await openerOf(run, mime)) === entry) await run(["gio", "mime", mime, opener]);
}

/** The registry's name for one of the app's types: letters, digits and dots, 39 characters at most. */
export const progId = (appId: string, { extensions, mime }: Pick<FileType, "extensions" | "mime">): string =>
  `Akan.${createHash("sha256").update(`${appId}\n${mime}`).digest("hex").slice(0, 16)}.${(extensions[0] ?? "file").replace(/[^a-z0-9]/g, "").slice(0, 12)}`;

const CLASSES = "HKCU\\Software\\Classes";
export const typeKey = (extension: string) => `${CLASSES}\\.${extension}`;

/** The registry's values for a type: key, value name (null: the default value) and data. */
export function typeValues(appId: string, exe: string, type: FileType): [string, string | null, string][] {
  const id = progId(appId, type);
  return [
    [`${CLASSES}\\${id}`, null, type.name],
    [`${CLASSES}\\${id}\\DefaultIcon`, null, `${exe},0`],
    [`${CLASSES}\\${id}\\shell\\open\\command`, null, `"${exe}" "%1"`],
    ...type.extensions.map((extension): [string, string, string] => [`${typeKey(extension)}\\OpenWithProgids`, id, ""]),
  ];
}

/**
 * Written last: a start that finds it reads nothing more, where a family of types has a dozen endings. A hash: reg.exe
 * answers in the OEM code page, which garbles a name or a profile folder that is not ASCII.
 */
export const typeMark = (appId: string, exe: string, type: FileType): [string, string, string] => [
  `${CLASSES}\\${progId(appId, type)}`,
  "AkanNative",
  createHash("sha256")
    .update([exe, type.name, ...type.extensions].join("|"))
    .digest("hex"),
];

/** Explorer reads new types at the next sign-in otherwise. */
export async function tellExplorer(): Promise<void> {
  const [associationsChanged, idList] = [0x08000000, 0];
  const { dlopen } = await import("bun:ffi");
  const shell = dlopen("shell32.dll", { SHChangeNotify: { args: ["i32", "u32", "ptr", "ptr"], returns: "void" } });
  shell.symbols.SHChangeNotify(associationsChanged, idList, null, null);
  shell.close();
}
