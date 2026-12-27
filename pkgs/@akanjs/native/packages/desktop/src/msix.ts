// An app from an .msix: the names its manifest (packages/cli/src/platforms/windows-msix.ts) and its running code share,
// and how it starts itself again. The class of a notification's click is that of every Windows app.
import { spawn } from "node:child_process";

/** The StartupTask of the autostart plugin. */
export const STARTUP_TASK = "AkanNativeAutostart";

/** The COM class a click on one of the app's notifications calls: the same in every version of the app. */
export function toastActivator(appId: string): string {
  const hash = new Bun.CryptoHasher("sha256").update(`akan-native toast activator ${appId}`).digest("hex");
  //? RFC 9562 version 8, a hash of one's own choice.
  return [hash.slice(0, 8), hash.slice(8, 12), `8${hash.slice(13, 16)}`, `a${hash.slice(17, 20)}`, hash.slice(20, 32)]
    .join("-")
    .toUpperCase();
}

const START_AFTER = "AKAN_NATIVE_START_AFTER";

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Starts `exe` as this process's successor, which waits for this one to end before it does anything
 * (`afterPredecessor`). The app is its own helper here: Windows in S mode starts no PowerShell, and a program from
 * outside the package would start the app without the package's identity.
 */
export function startSuccessor(exe: string, delayMs: number, env: Record<string, string | undefined>, cwd: string) {
  //? detached keeps it out of the job object that ends a process's children with it (libuv).
  const child = spawn(exe, [], {
    detached: true,
    stdio: "ignore",
    cwd,
    env: { ...env, [START_AFTER]: `${process.pid}:${delayMs}` },
  });
  return new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** Waits for the process this one succeeds, if any. */
export async function afterPredecessor(env: Record<string, string | undefined> = process.env): Promise<void> {
  const [pid = 0, delayMs = 0] = (env[START_AFTER] ?? "").split(":").map(Number);
  delete env[START_AFTER];
  if (!pid) return;
  while (isRunning(pid)) await Bun.sleep(50);
  if (delayMs > 0) await Bun.sleep(delayMs);
}
