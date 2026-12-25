import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { CodeAgentCommandLine, type CommandRisk, type ShellCommand, type ShellWord } from "./CodeAgentCommandLine";
import { asksForVersion, type CommandPlace, commandRules, type JudgedCommand } from "./CodeCommandRules";
import { realOrResolved } from "./codePaths";

export interface CommandJudgement {
  remember?: string[];
  risk?: CommandRisk;
}

type Folders = (string | undefined)[];

interface Where {
  now: Folders;
  /** Every folder the line has been in, which a `cd` that failed leaves it in. */
  seen: Folders;
}

const maxFolders = 16;
const maxNesting = 8;
const maxCommands = 200;

export class CodeCommandJudge {
  /** A longer line does not fit the question a person answers, so its answer covers that one run. */
  static readonly rememberedChars = 190;
  static readonly #program = /^[\w@%+.,:/~-]+$/;
  static readonly #reserved = new Set(
    "if then else elif fi for while until do done case esac select function in coproc".split(" "),
  );
  static readonly #systemDirs = new Set("/bin /sbin /usr/bin /usr/sbin /usr/local/bin /opt/homebrew/bin".split(" "));
  static readonly #scheme = /^(?:data|file|https?|blob):/i;

  readonly #root: string;
  readonly #dirs: string[];
  /** Whose code is the project's own: the same, and the workspace around a root narrowed to one app. */
  readonly #project: string[];

  constructor(root: string, { dirs = [], workspaceRoot = root }: { dirs?: string[]; workspaceRoot?: string } = {}) {
    this.#root = path.resolve(root);
    //? `/tmp` and `/private/tmp` are one folder on macOS, and a command may write either.
    const bothWays = (folders: string[]) => folders.flatMap((dir) => [path.resolve(dir), realOrResolved(dir)]);
    this.#dirs = bothWays([root, ...dirs]);
    this.#project = [...this.#dirs, ...bothWays([workspaceRoot])];
  }

  judge(line: string): CommandJudgement {
    const commands = CodeAgentCommandLine.read(line);
    if (!commands || commands.length > maxCommands) return { risk: "unread" };
    const judged = this.#walk(commands);
    const risk = (judged.find((command) => command.once) ?? judged.find((command) => command.risk))?.risk;
    if (judged.some((command) => command.once)) return { risk };
    const names = judged.flatMap(({ name }) => name ?? []);
    if (names.length === judged.length) return { remember: [...new Set(names)], ...(risk ? { risk } : {}) };
    const exact = line.trim();
    // What a variable or a substitution stands for can differ the next time the same line runs.
    if (exact.length > CodeCommandJudge.rememberedChars || /[\n$`]/.test(exact)) return { risk };
    return { remember: [exact], risk };
  }

  #walk(commands: ShellCommand[]): JudgedCommand[] {
    const judged: JudgedCommand[] = [];
    const around: Where[] = [];
    let where: Where = { now: [this.#root], seen: [this.#root] };
    for (const { words, depth, andThen } of commands) {
      while (around.length < depth) around.push(where);
      while (around.length > depth) where = around.pop() ?? where;
      judged.push(this.#command(words, where.now, 0));
      const next = CodeCommandJudge.#changesFolder(words) ? CodeCommandJudge.#into(words, where.now) : where.now;
      const seen = CodeCommandJudge.#union(where.seen, where.now, next);
      where = { now: andThen ? next : seen, seen };
    }
    return judged;
  }

  static #changesFolder([program]: ShellWord[]) {
    return program?.text === "cd";
  }

  static #into([, ...args]: ShellWord[], from: Folders): Folders {
    const target = args.find(({ text }) => !/^-(?:-|[A-Za-z@]+)$/.test(text));
    if (!target) return [homedir()];
    const to = CodeCommandJudge.#expandHome(target.text);
    if (target.head !== undefined || to === "-" || to.startsWith("~")) return [undefined];
    if (path.isAbsolute(to)) return [path.resolve(to)];
    return CodeCommandJudge.#union(from.map((dir) => (dir === undefined ? undefined : path.resolve(dir, to))));
  }

  static #union(...folders: Folders[]): Folders {
    const all = [...new Set(folders.flat())];
    return all.length > maxFolders ? [undefined] : all;
  }

  #command(words: ShellWord[], folders: Folders, nesting: number): JudgedCommand {
    const [program, ...args] = words;
    if (!program || program.expands || nesting > maxNesting || !CodeCommandJudge.#program.test(program.text))
      return { risk: "unread", once: true };
    // Lowercased: a case-insensitive disk runs `CURL` as `curl`.
    const base = path.posix.basename(program.text).toLowerCase();
    if (CodeCommandJudge.#reserved.has(base)) return { risk: "unread", once: true };
    const asked =
      CodeAgentCommandLine.alwaysAsked.get(base) ?? CodeAgentCommandLine.alwaysAsked.get(`${base} ${args[0]?.text}`);
    if (asked) return { risk: asked, once: true };
    // docker also pushes as `docker image push`, `docker compose push` and `docker build --push`.
    if (base === "docker" && args.some(({ text }) => text === "push" || text.startsWith("--push")))
      return { risk: "network", once: true };

    const place = this.#placeOf(folders);
    const rule = commandRules.get(base) ?? commandRules.get(base.replace(/[\d.]+$/, ""));
    const dir = path.posix.dirname(program.text);
    const byPath = program.text.includes("/") && !CodeCommandJudge.#systemDirs.has(dir);
    const installed = byPath
      ? /(?:^|\/)node_modules\/\.bin$/.test(dir) && place.inside({ ...program, text: `${dir}/../..` })
      : !rule && place.tool(program.text);
    if (byPath && !installed && !place.inside(program)) return { risk: "code" };
    if (asksForVersion(args, !!rule)) return { name: `${program.text} ${args[0]?.text}` };
    if (rule)
      return rule({
        program: program.text,
        args,
        place,
        again: (inner) => this.#command(inner, folders, nesting + 1),
      });
    if (byPath && !installed) return { name: program.text };
    if (!installed) return { risk: "unknown" };
    return place.within && args.every(place.inside) ? { name: program.text } : { risk: "code" };
  }

  #placeOf(folders: Folders): CommandPlace {
    const every = (test: (dir: string) => boolean) => folders.every((dir) => dir !== undefined && test(dir));
    const staysIn =
      (owners: string[]) =>
      ({ text, expands }: ShellWord) =>
        !expands &&
        CodeCommandJudge.#pathsIn(text).every((part) => {
          if (CodeCommandJudge.#scheme.test(part)) return false;
          const target = CodeCommandJudge.#expandHome(part);
          return !target.startsWith("~") && every((dir) => CodeCommandJudge.#owned(owners, path.resolve(dir, target)));
        });
    return {
      within: every((dir) => CodeCommandJudge.#owned(this.#project, dir)),
      inside: staysIn(this.#project),
      writable: staysIn(this.#dirs),
      script: (name) => every((dir) => CodeCommandJudge.#scriptsAt(dir).includes(name)),
      tool: (name) =>
        every((dir) =>
          CodeCommandJudge.#upward(dir).some((up) => existsSync(path.join(up, "node_modules", ".bin", name))),
        ),
    };
  }

  /** A dependency's files and git's own are in the project's folder, and neither is the project's own work. */
  static #owned(owners: string[], target: string) {
    return owners.some((dir) => {
      const relative = path.relative(dir, target);
      if (path.isAbsolute(relative)) return false;
      const segments = relative.toLowerCase().split(path.sep);
      return segments[0] !== ".." && !segments.includes("node_modules") && !segments.includes(".git");
    });
  }

  static #pathsIn(text: string) {
    const parts = text.includes("=") ? [text, ...text.split("=").slice(1)] : [text];
    return /^-[A-Za-z]./.test(text) ? [...parts, text.slice(2)] : parts;
  }

  static #expandHome(text: string) {
    return text === "~" || text.startsWith("~/") ? path.join(homedir(), text.slice(1)) : text;
  }

  static #upward(dir: string) {
    const dirs = [dir];
    for (let at = dir; path.dirname(at) !== at; at = path.dirname(at)) dirs.push(path.dirname(at));
    return dirs;
  }

  static #scriptsAt(dir: string): string[] {
    const manifest = CodeCommandJudge.#upward(dir)
      .map((up) => path.join(up, "package.json"))
      .find((file) => existsSync(file));
    if (!manifest) return [];
    try {
      const { scripts } = JSON.parse(readFileSync(manifest, "utf8")) as { scripts?: Record<string, unknown> };
      return Object.keys(scripts ?? {});
    } catch {
      return [];
    }
  }
}
