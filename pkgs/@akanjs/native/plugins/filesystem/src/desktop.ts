// Desktop: node:fs from the Bun Worker. Bases follow Tauri's app directories
// (tauri/crates/tauri/src/path/desktop.rs: app_data_dir, app_cache_dir, document_dir) and
// Electrobun's Utils.paths (electrobun/package/src/sdks/main/core/Utils.ts:649-708), with a "files"
// folder of their own inside the app folders: ~/Library/Application Support/<id> also holds other
// plugins' state (preferences.json, device-id) and ~/Library/Caches/<id> holds WKWebView's cache.
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { appTempDir } from "../../../packages/desktop/src/paths.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { DesktopFiles } from "./desktopFiles.ts";
import type { Dirs } from "./desktopPath.ts";
import type { FilesystemApi } from "./index.ts";

/** The base folders for an app. Windows and Linux are unverified until those milestones. */
export function baseDirs(
  ctx: Pick<DesktopContext, "app" | "appDataDir">,
  platform = process.platform,
  env = process.env,
  home = homedir(),
  tmp = tmpdir(),
): Dirs {
  const id = ctx.app.id;
  const cacheRoot =
    platform === "darwin"
      ? join(home, "Library", "Caches")
      : platform === "win32"
        ? env.LOCALAPPDATA || join(home, "AppData", "Local")
        : env.XDG_CACHE_HOME?.startsWith("/")
          ? env.XDG_CACHE_HOME
          : join(home, ".cache");
  return {
    data: join(ctx.appDataDir, "files"),
    cache: join(cacheRoot, id, "files"),
    documents: platform === "win32" ? join(env.USERPROFILE || home, "Documents") : join(home, "Documents"),
    temp: join(appTempDir(id, platform, env, home, tmp), "files"),
  };
}

export function createDesktopFilesystem(dirsFor: (ctx: DesktopContext) => Dirs = baseDirs) {
  const files = new DesktopFiles(dirsFor);
  return defineDesktopPlugin<FilesystemApi>({
    id: "filesystem",
    methods: {
      readFile: (args: unknown, ctx: DesktopContext) => files.readFile(args, ctx),
      writeFile: (args, ctx) => files.writeFile(args, ctx),
      readDir: (args, ctx) => files.readDir(args, ctx),
      stat: (args, ctx) => files.stat(args, ctx),
      exists: (args, ctx) => files.exists(args, ctx),
      mkdir: (args, ctx) => files.mkdir(args, ctx),
      remove: (args, ctx) => files.remove(args, ctx),
      rename: (args, ctx) => files.move(args, ctx, false),
      copy: (args, ctx) => files.move(args, ctx, true),
      paths: (_args, ctx) => files.paths(ctx),
    },
  });
}

export default createDesktopFilesystem();
