// akan-native build linux --package deb: a package for Debian and Ubuntu, which installs WebKitGTK and GTK with the app.
//
//   <fileName>-<version>-<arch>.deb = an `ar` archive (deb(5)) of, in this order:
//     debian-binary     "2.0"
//     control.tar.gz    ./control: name, version, what it needs
//     data.tar.gz       /opt/<app id>/                                       the app folder as `build linux` makes it
//                       /usr/share/applications/<app id>.deb.desktop        the launcher entry with the link schemes
//                       /usr/share/icons/hicolor/256x256/apps/<app id>.png
//
// - The installed folder is root's, so the updates plugin cannot replace it: `app.packagedAs` in the package's boot.json
//   tells it to ask nobody (plugins/updates/src/desktopPackaged.ts), and the host to write no launcher entry of
//   its own (packages/desktop/src/host.ts).
// - No maintainer scripts: dpkg runs the triggers of desktop-file-utils and hicolor-icon-theme for the two shared
//   folders, and a removal leaves each user's data, which root's scripts have no business in.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktopEntry, packageEntry } from "../../../desktop/src/deeplinks.ts";
import { mimePackage } from "../../../desktop/src/fileTypes.ts";
import { requiredGlibc } from "../lib/addons.ts";
import { documentTypes } from "../lib/documents.ts";
import { execOrThrow } from "../lib/exec.ts";
import { log } from "../lib/log.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { builtShortcuts, desktopShortcuts } from "../lib/shortcuts.ts";
import type { DesktopArch } from "../lib/updates.ts";
import { markPackaged, targetArch } from "./desktop.ts";
import { folderSize } from "./windows-installer.ts";

const DEBIAN_ARCH: Record<DesktopArch, string> = { x64: "amd64", arm64: "arm64" };

export interface DebControl {
  id: string;
  name: string;
  version: string;
  build: number;
  arch: DesktopArch;
  /** desktop.publisher; the app's name without one. */
  publisher?: string;
  /** The app opens links or files. */
  opens: boolean;
  /** The package brings file types no system knows by itself. */
  brings: boolean;
  /** lib/addons.ts requiredGlibc. */
  glibc?: string;
  /** What the installed files take, in bytes. */
  size: number;
}

/** A package name has lowercase letters, digits, "+", "-" and "." (Debian Policy 5.6.7); an app id may have "_" too. */
export const debName = (id: string) => id.toLowerCase().replaceAll("_", "-");

/** The control file. The build number is the Debian revision, so the same version built again is an upgrade. */
export function debControl(input: DebControl): string {
  const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
  const depends = [
    input.glibc ? `libc6 (>= ${input.glibc})` : "libc6",
    "libgtk-3-0",
    "libwebkit2gtk-4.1-0 (>= 2.40)",
    //? Their triggers write the caches a desktop finds the app of a link or a file in, and the type of a file.
    ...(input.opens ? ["desktop-file-utils"] : []),
    ...(input.brings ? ["shared-mime-info"] : []),
  ];
  return [
    `Package: ${debName(input.id)}`,
    `Version: ${input.version}-${input.build}`,
    `Architecture: ${DEBIAN_ARCH[input.arch]}`,
    `Maintainer: ${oneLine(input.publisher ?? input.name)}`,
    `Installed-Size: ${Math.ceil(input.size / 1024)}`,
    `Depends: ${depends.join(", ")}`,
    "Section: misc",
    "Priority: optional",
    `Description: ${oneLine(input.name)}`,
    "",
  ].join("\n");
}

/** An `ar` archive in the common format dpkg reads: a 60-byte header for each member, padded to an even offset. */
export function arArchive(members: { name: string; data: Uint8Array }[]): Buffer {
  return Buffer.concat([
    Buffer.from("!<arch>\n"),
    ...members.flatMap(({ name, data }) => [
      Buffer.from(
        `${name.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${String(data.length).padEnd(10)}\`\n`,
      ),
      data,
      Buffer.from(data.length % 2 ? "\n" : ""),
    ]),
  ]);
}

//? dpkg reads GNU and ustar archives and refuses a pax one; node_modules has names longer than ustar holds.
const tarOf = (dir: string, file: string) =>
  execOrThrow(
    [
      "tar",
      "--format=gnu",
      "--sort=name",
      "--owner=root:0",
      "--group=root:0",
      "--mode=u+rwX,go+rX,go-w",
      "-czf",
      file,
      "-C",
      dir,
      ".",
    ],
    { echo: false },
  );

/** Writes the package beside the app folder and answers its path. */
export async function buildDeb(ctx: BuildContext, folder: string): Promise<string> {
  const { app, deepLinks, desktop, incoming, updates } = ctx.project.config;
  const types = documentTypes(incoming?.documents);
  const mimes = mimePackage(types);
  const arch = targetArch(ctx);
  const gen = join(ctx.outDir, "gen", "deb");
  rmSync(gen, { recursive: true, force: true });
  const installed = join(gen, "data", "opt", app.id);
  const shared = join(gen, "data", "usr", "share");
  mkdirSync(join(gen, "control"), { recursive: true });
  mkdirSync(join(shared, "applications"), { recursive: true });
  cpSync(folder, installed, { recursive: true, verbatimSymlinks: true });
  markPackaged(join(installed, "resources", "boot.json"), "deb");

  const icon = join(installed, "resources", "icon.png");
  writeFileSync(
    join(shared, "applications", packageEntry(app.id)),
    desktopEntry(app.name, `/opt/${app.id}/${app.fileName}`, deepLinks.schemes, {
      id: app.id,
      icon: existsSync(icon),
      categories: "Utility;",
      types,
      shortcuts: desktopShortcuts(builtShortcuts(ctx.project), app.locales),
    }),
  );
  if (mimes) {
    mkdirSync(join(shared, "mime", "packages"), { recursive: true });
    writeFileSync(join(shared, "mime", "packages", `${app.id}.xml`), mimes);
  }
  if (existsSync(icon)) {
    const icons = join(shared, "icons", "hicolor", "256x256", "apps");
    mkdirSync(icons, { recursive: true });
    cpSync(icon, join(icons, `${app.id}.png`));
  }
  const glibc = requiredGlibc(installed, arch);
  writeFileSync(
    join(gen, "control", "control"),
    debControl({
      id: app.id,
      name: app.name,
      version: app.version,
      build: app.build,
      arch,
      opens: deepLinks.schemes.length + types.length > 0,
      brings: !!mimes,
      size: folderSize(installed).disk,
      ...(desktop.publisher ? { publisher: desktop.publisher } : {}),
      ...(glibc ? { glibc } : {}),
    }),
  );

  log.step("package: deb");
  if (updates)
    log.info(
      "the updates plugin asks no server in a .deb: give out the next version as a .deb, or by an apt repository",
    );
  await tarOf(join(gen, "control"), join(gen, "control.tar.gz"));
  await tarOf(join(gen, "data"), join(gen, "data.tar.gz"));
  const archive = arArchive([
    { name: "debian-binary", data: Buffer.from("2.0\n") },
    ...["control.tar.gz", "data.tar.gz"].map((name) => ({ name, data: readFileSync(join(gen, name)) })),
  ]);
  const outFile = join(ctx.outDir, `${app.fileName}-${app.version}-${arch}.deb`);
  writeFileSync(outFile, archive);
  rmSync(gen, { recursive: true, force: true });
  log.info(
    `package ${outFile} (${Math.round(archive.length / 1024 / 1024)} MB${glibc ? `, glibc ${glibc} and later` : ""})`,
  );
  return outFile;
}
