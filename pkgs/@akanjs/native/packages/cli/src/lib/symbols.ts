import { cpSync, existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { DesktopOs } from "../../../core/src/boot.ts";
import { execOrThrow } from "./exec.ts";
import { log } from "./log.ts";
import type { BuildContext } from "./prepare.ts";
import { hostArch } from "./updates.ts";

/**
 * The folder beside a release's output that holds what a crash of its native code is read with (a dSYM, a PDB, R8's
 * mapping). Made again by every release build: symbols fit the one binary they were made with.
 */
export function symbolsFolder(ctx: BuildContext, dir: string): string {
  const symbols = join(dir, "symbols");
  rmSync(symbols, { recursive: true, force: true });
  mkdirSync(symbols, { recursive: true });
  ctx.symbols = symbols;
  return symbols;
}

/** The debug information swiftc's `-g` left beside `exe` stays there; the executable that ships carries none of it. */
export const stripSwift = (exe: string) => execOrThrow(["xcrun", "strip", "-S", exe], { echo: false });

/** What rustc adds for a release: its profile strips the library, which on Windows and Linux drops the symbols too. */
export const SHELL_SYMBOL_ARGS: Record<DesktopOs, string[]> = {
  macos: ["-C", "split-debuginfo=packed"],
  windows: ["-C", "strip=none"],
  linux: ["-C", "strip=none"],
};

/** Copies the shell's library into the app, and for a release its debug symbols beside the build's output. */
export async function shipShell(ctx: BuildContext, os: DesktopOs, lib: string, to: string): Promise<void> {
  cpSync(lib, to);
  if (ctx.dev) return;
  const symbols = symbolsFolder(ctx, ctx.outDir);
  if (os === "linux") {
    const debug = join(symbols, `${basename(lib)}.debug`);
    //? A distribution's binutils read one CPU's files; the ones for another come with its cross compiler.
    const other =
      ctx.arch && ctx.arch !== hostArch() ? `${ctx.arch === "arm64" ? "aarch64" : "x86_64"}-linux-gnu-` : "";
    const split = [
      [`${other}objcopy`, "--only-keep-debug", lib, debug],
      [`${other}objcopy`, "--strip-all", `--add-gnu-debuglink=${debug}`, lib, to],
    ];
    try {
      for (const command of split) await execOrThrow(command, { echo: false });
    } catch (error) {
      log.warn(
        `the shell's library ships with its debug symbols inside (binutils' objcopy): ${(error as Error).message}`,
      );
    }
    return;
  }
  const file = os === "macos" ? `${lib}.dSYM` : lib.replace(/\.dll$/, ".pdb");
  //? cargo's release/*.dSYM is a link into its deps folder, which the next build writes over.
  if (existsSync(file)) cpSync(realpathSync(file), join(symbols, basename(file)), { recursive: true });
  else log.warn(`no debug symbols of the desktop shell were made (${file})`);
}
