import fs from "node:fs";
import path from "node:path";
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
  //? A package that is there and still fails after its restart (no such export, no main file) is not waited for again.
  readonly #tried = new Set<string>();
  #timer: Timer | null = null;
  #wasInstalled = false;
  #stopped = false;

  constructor(root: string, logger: Logger, onInstalled: (names: string[]) => void) {
    this.#root = root;
    this.#logger = logger;
    this.#onInstalled = onInstalled;
  }

  note(status: DevBuildStatus): void {
    if (status.ok) {
      this.#missing.delete(status.phase);
      return;
    }
    const names = MissingPackage.namesIn(status.message ?? "").filter(
      (name) => !this.#tried.has(name) || !this.#isInstalled(name),
    );
    if (this.#stopped || names.length === 0) return;
    const known = new Set(this.#names);
    this.#missing.set(status.phase, names);
    const said = names.filter((name) => !known.has(name));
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
    for (const name of names) this.#tried.add(name);
    this.#onInstalled(names);
  }

  #isInstalled(name: string): boolean {
    const scopes = ["apps", "libs"].flatMap((folder) => {
      const dir = path.join(this.#root, folder);
      return fs.existsSync(dir) ? fs.readdirSync(dir).map((scope) => path.join(dir, scope)) : [];
    });
    return [this.#root, ...scopes].some((dir) => fs.existsSync(path.join(dir, "node_modules", name, "package.json")));
  }
}
