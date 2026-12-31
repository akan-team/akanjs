import fs from "node:fs";
import type { Logger } from "akanjs/common";
import type { BuildPhase, DevBuildStatus } from "akanjs/server/buildContract";
import { MissingPackage } from "akanjs/server/lifecycle/missingPackage";

type ServedPart = "pages" | "backend";

/** Names a package nobody installed, and waits for `bun install` where nothing is served without it. */
export class InstallWait {
  static pollMs = 1_000;
  readonly #root: string;
  readonly #logger: Logger;
  readonly #onInstalled: (names: string[], options: { hasPages: boolean }) => void;
  readonly #told = new Map<BuildPhase, string[]>();
  readonly #awaited = new Map<BuildPhase, string[]>();
  readonly #served = new Set<ServedPart>();
  #begunAt = 0;
  #timer: Timer | null = null;
  #wasInstalled = false;
  #stopped = false;

  constructor(root: string, logger: Logger, onInstalled: (names: string[], options: { hasPages: boolean }) => void) {
    this.#root = root;
    this.#logger = logger;
    this.#onInstalled = onInstalled;
  }

  /** Before anything is built or booted. */
  begin(): void {
    this.#rest();
    this.#told.clear();
    this.#served.clear();
    this.#begunAt = Date.now();
  }

  /** The first good build, whose pages outlast a later one that fails, or the first good boot. */
  serves(part: ServedPart): void {
    this.#served.add(part);
    this.#forget(part);
  }

  note({ phase, ok, message = "" }: DevBuildStatus): void {
    if (ok) {
      if (phase === "pages") this.serves("pages");
      this.#forget(phase);
      return;
    }
    if (this.#stopped) return;
    //? `scan` is a config the running server did not take.
    const isFirst = phase !== "scan" && !this.#served.has(phase === "backend" ? "backend" : "pages");
    const names = MissingPackage.namesIn(message, this.#root);
    const missing = names.filter((name) => !this.#isInstalled(name));
    const awaited = names.filter(
      (name) => (isFirst || phase === "backend") && (missing.includes(name) || (isFirst && this.#cameSince(name))),
    );
    this.#tell(phase, missing, awaited.length > 0);
    if (!awaited.length) return;
    this.#awaited.set(phase, awaited);
    this.#timer ??= setInterval(() => this.#poll(), InstallWait.pollMs);
  }

  stop(): void {
    this.#stopped = true;
    this.#rest();
  }

  #forget(phase: BuildPhase): void {
    this.#told.delete(phase);
    this.#awaited.delete(phase);
  }

  #tell(phase: BuildPhase, missing: string[], isAwaited: boolean): void {
    if (!missing.length) return;
    const known = new Set([...this.#told.values()].flat());
    this.#told.set(phase, missing);
    const said = missing.filter((name) => !known.has(name));
    if (!said.length) return;
    const next = isAwaited ? "; the dev server then restarts on its own" : ", then save again";
    this.#logger.warn(
      `Not installed: ${said.join(", ")}. Run \`bun install\`, or \`bun add\` for one that no package.json lists${next}.`,
    );
  }

  #rest(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#wasInstalled = false;
    this.#awaited.clear();
  }

  //? Seen twice before it counts: `bun install` is still writing other packages when this one appears.
  #poll(): void {
    const names = [...new Set([...this.#awaited.values()].flat())];
    if (names.length === 0) {
      this.#rest();
      return;
    }
    const installed = names.every((name) => this.#isInstalled(name));
    if (!installed || !this.#wasInstalled) {
      this.#wasInstalled = installed;
      return;
    }
    this.#rest();
    //? Taken in now: one that fails again by a wrong path into it is no newcomer any more.
    this.#begunAt = Date.now();
    this.#onInstalled(names, { hasPages: this.#served.has("pages") });
  }

  #isInstalled(name: string): boolean {
    return MissingPackage.folderOf(name, this.#root) !== null;
  }

  //? `git pull && bun install`: the package is there before the build that lacked it has failed. One that was there when
  //? the dev server began is only imported by a wrong path.
  #cameSince(name: string): boolean {
    const folder = MissingPackage.folderOf(name, this.#root);
    return folder !== null && fs.statSync(folder).ctimeMs > this.#begunAt;
  }
}
