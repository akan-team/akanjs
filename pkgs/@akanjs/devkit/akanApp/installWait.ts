import fs from "node:fs";
import type { Logger } from "akanjs/common";
import type { BuildPhase, DevBuildStatus } from "akanjs/server/buildContract";
import { MissingPackage } from "akanjs/server/lifecycle/missingPackage";

/** Holds a build or a boot that failed on a package nobody installed until `bun install` brings it. */
export class InstallWait {
  static pollMs = 1_000;
  readonly #root: string;
  readonly #logger: Logger;
  readonly #onInstalled: (names: string[]) => void;
  readonly #missing = new Map<BuildPhase, string[]>();
  #begunAt = 0;
  #timer: Timer | null = null;
  #wasInstalled = false;
  #stopped = false;

  constructor(root: string, logger: Logger, onInstalled: (names: string[]) => void) {
    this.#root = root;
    this.#logger = logger;
    this.#onInstalled = onInstalled;
  }

  /** Before anything is built or booted. */
  begin(): void {
    this.#rest();
    this.#begunAt = Date.now();
  }

  note(status: DevBuildStatus): void {
    if (status.ok) {
      this.#missing.delete(status.phase);
      return;
    }
    const names = MissingPackage.namesIn(status.message ?? "").filter(
      (name) => !this.#isInstalled(name) || this.#cameSince(name),
    );
    if (this.#stopped || names.length === 0) return;
    const known = new Set(this.#names);
    this.#missing.set(status.phase, names);
    const said = names.filter((name) => !known.has(name) && !this.#isInstalled(name));
    if (said.length > 0)
      this.#logger.warn(
        `Not installed: ${said.join(", ")}. Run \`bun install\`, or \`bun add\` for one that no package.json lists; the dev server then restarts on its own.`,
      );
    this.#timer ??= setInterval(() => this.#poll(), InstallWait.pollMs);
  }

  stop(): void {
    this.#stopped = true;
    this.#rest();
  }

  get #names(): string[] {
    return [...new Set([...this.#missing.values()].flat())];
  }

  #rest(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#wasInstalled = false;
    this.#missing.clear();
  }

  //? Seen twice before it counts: `bun install` is still writing other packages when this one appears.
  #poll(): void {
    const names = this.#names;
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
    this.#onInstalled(names);
  }

  #isInstalled(name: string): boolean {
    return this.#folderOf(name) !== null;
  }

  //? `git pull && bun install`: the package is there before the build that lacked it has failed. One that was there when
  //? the dev server began is only imported by a wrong path.
  #cameSince(name: string): boolean {
    const folder = this.#folderOf(name);
    return folder !== null && fs.statSync(folder).ctimeMs > this.#begunAt;
  }

  #folderOf(name: string): string | null {
    return MissingPackage.folderOf(name, this.#root);
  }
}
