// Hands a small text file (a vCard, a calendar event) to the user's own app for it. That app reads the file after this
// call has returned, so the file stays until the app starts again.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AkanNativeError } from "../../core/src/index.ts";
import { appTempDir, makePrivateDir } from "./paths.ts";
import { type DesktopContext, externalOpenAllowed } from "./plugin.ts";

export type OpenFile = (path: string, ctx: DesktopContext) => Promise<void>;

/** macOS: `open`. Windows and Linux: the shell's `shell.open`, which takes a path on Windows and a file: URL on Linux. */
export const openFile: OpenFile = async (path, ctx) => {
  if (process.platform !== "darwin") {
    await ctx.shell("shell.open", { url: process.platform === "win32" ? path : pathToFileURL(path).href });
    return;
  }
  const proc = Bun.spawn(["/usr/bin/open", path], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code === 0) return;
  if (/-10814|No application knows/.test(stderr)) throw new AkanNativeError("NOT_FOUND", "no app opens this file");
  throw new AkanNativeError("INTERNAL", `open failed (${code}): ${stderr.trim()}`);
};

const folderOf = (ctx: DesktopContext, plugin: string) => join(appTempDir(ctx.app.id), plugin);

/** For the plugin's `setup`: removes what it handed over in earlier runs. */
export function forgetOpenedText(ctx: DesktopContext, plugin: string): void {
  try {
    rmSync(folderOf(ctx, plugin), { recursive: true, force: true });
  } catch (error) {
    console.warn(`[akan-native] ${plugin}: could not empty its temporary folder`, error);
  }
}

export async function openText(
  ctx: DesktopContext,
  plugin: string,
  file: { name: string; text: string },
  open: OpenFile = openFile,
): Promise<void> {
  if (!externalOpenAllowed())
    throw new AkanNativeError("NOT_ALLOWED", "at most one file per second leaves the app; try again later");
  makePrivateDir(folderOf(ctx, plugin));
  const path = join(makePrivateDir(join(folderOf(ctx, plugin), randomUUID())), file.name);
  await Bun.write(path, file.text);
  await open(path, ctx);
}
