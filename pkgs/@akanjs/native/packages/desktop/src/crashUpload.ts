import { dlopen } from "bun:ffi";

/** Bun's own switch. DO_NOT_TRACK would do too, but other programs the app starts may read that one. */
export const CRASH_UPLOAD_ENV = "BUN_ENABLE_CRASH_REPORTING";
export const NO_CRASH_UPLOAD = "0";

/**
 * A crashed Bun program sends a report to Bun's service on macOS and Windows unless its environment says no, and a
 * desktop app is one (`bun build --compile`). A value the person or the app set stays.
 *
 * `process.env` reaches what the app starts. Bun's crash handler asks elsewhere: on macOS the C library, at the crash,
 * which `process.env` does not write to; on Windows a copy of the environment made as the process starts, so there only
 * a program started with the variable is covered.
 */
export function keepCrashesHere(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): void {
  if (env[CRASH_UPLOAD_ENV]) return;
  env[CRASH_UPLOAD_ENV] = NO_CRASH_UPLOAD;
  if (platform !== "darwin") return;
  const libc = dlopen("libSystem.B.dylib", { setenv: { args: ["ptr", "ptr", "i32"], returns: "i32" } });
  const cstr = (text: string) => new TextEncoder().encode(`${text}\0`);
  libc.symbols.setenv(cstr(CRASH_UPLOAD_ENV), cstr(NO_CRASH_UPLOAD), 1);
}
