import path from "node:path";
import { readModuleSource } from "../transforms/moduleSource";
import { isNodeModule } from "../transforms/moduleSyntax";
import { StartReach, type StartReached } from "../transforms/startReach";
import type { StartRun } from "../transforms/startReader";
import type { AskedExports } from "./clientBuildTypes";

export interface StartOpeningsInput {
  resolve: (specifier: string, fromDir: string) => Promise<string | null>;
}

interface StartAsk {
  file: string;
  /** Null for the file as it is evaluated. */
  name: string | null;
  path: string[];
  next?: StartAsk[];
  opened?: string[];
}

const scriptFile = /\.[cm]?[jt]sx?$/;

/**
 * Which files a page opens by itself as it starts, with `import()`: a late part it draws, a hook's or an effect's own
 * `import()`, one a module makes as it is loaded, and what those open in turn. It is read from the source, so it is what
 * the code says without its conditions (`StartReader`): a part behind a condition, a press or a class instance is not in
 * it, and neither is one a package outside the workspace opens; a part handed to a component that keeps it is.
 */
export class StartOpenings {
  readonly #resolve: StartOpeningsInput["resolve"];
  readonly #reaches = new Map<string, StartReach | null>();
  readonly #asks = new Map<string, StartAsk>();
  /** Why a file could not be read, by file: what it opens is missing in the answers. */
  readonly unread = new Map<string, string>();

  constructor({ resolve }: StartOpeningsInput) {
    this.#resolve = resolve;
  }

  /** `asked`: the exports a page draws; `evaluated`: the modules it loads that hold an `import()`. */
  async openedBy(asked: AskedExports, evaluated: Iterable<string> = []): Promise<Set<string>> {
    const asks = [
      ...[...asked].flatMap(([file, names]) =>
        (names ?? this.#exportsOf(file)).map((name) => this.#ask(path.resolve(file), name, [])),
      ),
      ...[...evaluated].map((file) => this.#ask(path.resolve(file), null, [])),
    ];
    const opened = new Set<string>();
    const seen = new Set(asks);
    for (const ask of seen) {
      if (!ask.next) await this.#answer(ask);
      for (const file of ask.opened ?? []) opened.add(file);
      for (const next of ask.next ?? []) seen.add(next);
    }
    return opened;
  }

  #ask(file: string, name: string | null, member: string[]): StartAsk {
    const key = [file, name ?? "", ...member].join("\0");
    return this.#asks.getOrInsertComputed(key, () => ({ file, name, path: member }));
  }

  #reachOf(file: string): StartReach | null {
    return this.#reaches.getOrInsertComputed(file, () => {
      if (!scriptFile.test(file) || isNodeModule(file)) return null;
      try {
        return StartReach.read(readModuleSource(file), file);
      } catch (error) {
        this.#leaveOut(file, error);
        return null;
      }
    });
  }

  #leaveOut(file: string, error: unknown): void {
    this.unread.set(file, error instanceof Error ? error.message : String(error));
  }

  #exportsOf(file: string): string[] {
    return this.#reachOf(path.resolve(file))?.exports ?? [];
  }

  async #answer(ask: StartAsk): Promise<void> {
    ask.next = [];
    ask.opened = [];
    const reach = this.#reachOf(ask.file);
    if (!reach) return;
    try {
      const reached: StartReached =
        ask.name === null ? { kind: "run", run: reach.evaluated } : reach.exported(ask.name, ask.path);
      await this.#follow(ask, reach, reached, new Set());
    } catch (error) {
      this.#leaveOut(ask.file, error);
    }
  }

  async #follow(ask: StartAsk, reach: StartReach, reached: StartReached, ran: Set<StartRun>): Promise<void> {
    if (reached.kind === "run") return await this.#run(ask, reach, reached.run, ran);
    const from = path.dirname(ask.file);
    if (reached.kind === "import") {
      const file = await this.#resolve(reached.from.specifier, from);
      if (!file) return;
      const { imported } = reached.from;
      if (imported !== "*") ask.next?.push(this.#ask(file, imported, reached.path));
      else if (reached.path[0]) ask.next?.push(this.#ask(file, reached.path[0], reached.path.slice(1)));
      return;
    }
    for (const specifier of reached.specifiers) {
      const file = await this.#resolve(specifier, from);
      if (file) ask.next?.push(this.#ask(file, reached.name, reached.path));
    }
  }

  //? `ran`: a component that draws itself, through its children or another one, runs once.
  async #run(ask: StartAsk, reach: StartReach, run: StartRun, ran: Set<StartRun>): Promise<void> {
    if (ran.has(run)) return;
    ran.add(run);
    const { uses, opens } = run;
    for (const { specifier, names } of opens) {
      const file = await this.#resolve(specifier, path.dirname(ask.file));
      if (!file) continue;
      ask.opened?.push(file);
      ask.next?.push(this.#ask(file, null, []), ...names.map((name) => this.#ask(file, name, [])));
    }
    for (const use of uses) await this.#follow(ask, reach, reach.named(use), ran);
  }
}
