// An app from a package (boot.json `app.packagedAs`) has its files replaced while it runs: `apt upgrade` and macOS's
// `installer` do not end it. Its process keeps the shell and the host it started with, and only a restart brings the
// next version whole.

import { readFileSync, statSync } from "node:fs";
import type { AppInfo } from "../../core/src/boot.ts";

export type ReplacedBy = Required<Pick<AppInfo, "version" | "build">>;

/** An upgrade puts its files in place one after another, and an app started among them would be half of each version. */
const SETTLED_MS = 5_000;

/** Asks which app lies in the place of `running` by now, whose boot.json is `bootFile`: null while it is the same one. */
export function replacedBy(bootFile: string, running: AppInfo, settledMs = SETTLED_MS): () => ReplacedBy | null {
  if (!running.packagedAs) return () => null;
  const started = readFileSync(bootFile, "utf8");
  return () => {
    try {
      const now = readFileSync(bootFile, "utf8");
      if (now === started) return null;
      if (Math.abs(Date.now() - statSync(bootFile).ctimeMs) < settledMs) return null;
      const { version, build = 1 } = (JSON.parse(now) as { app: AppInfo }).app;
      return { version, build };
    } catch {
      //? The package is being removed: there is no app to start again.
      return null;
    }
  };
}
