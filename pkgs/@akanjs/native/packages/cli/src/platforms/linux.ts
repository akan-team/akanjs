// akan-native build linux: a folder with the Bun runtime, the TAO/WRY shared library and the web app
// (docs/architecture.md §3.3, §8), with --installer an AppImage of it (linux-appimage.ts) and a tar.gz that installs it
// for one user (linux-install.ts), and with --package deb a Debian package (linux-deb.ts).
//
//   <name>/
//     <exe>                      bun build --compile (main + plugin host Worker)
//     lib/libakan_native_desktop.so     native/desktop (Rust cdylib; WebKitGTK 4.1 and GTK 3 from the system)
//     resources/                 platforms/desktop.ts, plus icon.rgba (the window icon) and icon.png (the desktop
//                                entry's, which the deep links install: packages/desktop/src/deeplinks.ts)

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { iconArt, windowIcon } from "../lib/icons.ts";
import { resize } from "../lib/image.ts";
import type { Launched, LaunchOptions } from "../lib/launch.ts";
import { dim, log } from "../lib/log.ts";
import { encodePng } from "../lib/png.ts";
import type { BuildContext } from "../lib/prepare.ts";
import { shipShell } from "../lib/symbols.ts";
import {
  buildNativeLibrary,
  compileExecutable,
  folderSize,
  launchExecutable,
  NATIVE_LIB,
  requireHost,
  resourcesOf,
  targetArch,
  writeDesktopResources,
} from "./desktop.ts";
import { buildAppImage } from "./linux-appimage.ts";
import { buildDeb } from "./linux-deb.ts";
import { buildLinuxInstaller } from "./linux-install.ts";

const exePath = (ctx: BuildContext, dir: string) => join(dir, ctx.project.config.app.fileName);

export async function buildLinux(ctx: BuildContext): Promise<string> {
  requireHost("linux");
  const { outDir } = ctx;
  const { config } = ctx.project;
  const lib = await buildNativeLibrary("linux", !ctx.dev, targetArch(ctx));

  const dir = join(outDir, config.app.fileName);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(dir, "lib"), { recursive: true });

  await compileExecutable(ctx, exePath(ctx, dir));
  await shipShell(ctx, "linux", lib, join(dir, "lib", NATIVE_LIB.linux));

  const resources = resourcesOf("linux", dir);
  writeDesktopResources(ctx, resources, "linux");
  const art = iconArt(config);
  if (art) {
    writeFileSync(join(resources, "icon.rgba"), windowIcon(art.master));
    writeFileSync(join(resources, "icon.png"), encodePng(resize(art.master, 256, 256)));
  }
  if (ctx.linux?.appImage) {
    ctx.artifacts.push({ kind: "installer", path: await buildAppImage(ctx, dir) });
    ctx.artifacts.push({ kind: "installer", path: await buildLinuxInstaller(ctx, dir) });
  }
  if (ctx.linux?.deb) ctx.artifacts.push({ kind: "installer", path: await buildDeb(ctx, dir) });
  const size = await folderSize(dir);
  if (size) log.info(dim(`size ${size}`));
  return dir;
}

export async function launchLinux(ctx: BuildContext, dir: string, opts: LaunchOptions): Promise<Launched> {
  return launchExecutable(exePath(ctx, dir), opts);
}
