import type { CommandRisk, ShellWord } from "./CodeAgentCommandLine";
import { CodeCommandScripts } from "./CodeCommandScripts";

export interface JudgedCommand {
  name?: string;
  risk?: CommandRisk;
  once?: boolean;
}

export interface CommandPlace {
  within: boolean;
  inside: (word: ShellWord) => boolean;
  /** As `inside`, for a program that writes: `--app` holds it to one folder and still runs the workspace's code. */
  writable: (word: ShellWord) => boolean;
  tool: (name: string) => boolean;
}

export interface CommandCall {
  program: string;
  args: ShellWord[];
  place: CommandPlace;
  again: (words: ShellWord[]) => JudgedCommand;
  /** What the package script of that name does with these words behind it; `undefined` where there is none. */
  script: (name: string, passed: ShellWord[]) => JudgedCommand | undefined;
}

export type CommandRule = (call: CommandCall) => JudgedCommand;
type RiskyOptions = Record<string, CommandRisk>;

export const asked = (risk: CommandRisk): JudgedCommand =>
  risk === "loss" || risk === "unread" ? { risk, once: true } : { risk };

const plainSub = /^[A-Za-z0-9@][\w@.:/-]*$/;
const selfFlags = new Set(["--version", "-v", "-V", "--help"]);

const namesOption = ({ text }: ShellWord, option: string) => {
  if (!text.startsWith("-")) return false;
  const [name = ""] = text.split("=", 1);
  // GNU tools and git take any unambiguous beginning of a long option: `--har` is `--hard`.
  if (option.startsWith("--")) return name.length > 2 && option.startsWith(name);
  if (option.length > 2) return name === option || name === `-${option}`;
  return !text.startsWith("--") && name.includes(option.slice(1));
};

const after = (args: ShellWord[], plain: RegExp) => {
  const at = args.findIndex(({ text }) => !plain.test(text));
  return at < 0 ? [] : args.slice(at);
};

/** A word the shell fills in can turn out to be any option, unless what is written already names one. */
const mayBeAnyOption = ({ text, expands, head }: ShellWord) =>
  head !== undefined && ((!head && expands) || (text.startsWith("-") && !head.includes("=")));

const riskOf = (args: ShellWord[], options: RiskyOptions): CommandRisk | undefined => {
  for (const [option, risk] of Object.entries(options)) if (args.some((arg) => namesOption(arg, option))) return risk;
  return args.some(mayBeAnyOption) ? "unread" : undefined;
};

const reads: CommandRule = ({ program }) => ({ name: program });

const readsUnless =
  (options: RiskyOptions): CommandRule =>
  ({ program, args }) => {
    const risk = riskOf(args, options);
    return risk ? asked(risk) : { name: program };
  };

const writesInside: CommandRule = ({ program, args, place }) =>
  args.every(place.writable) ? { name: program } : asked("write");

export const ofProject = (name: string, { args, place }: CommandCall, options: RiskyOptions = {}): JudgedCommand => {
  if (!place.within || !args.every(place.inside)) return asked("code");
  const risk = riskOf(args, options);
  return risk ? asked(risk) : { name };
};

const interpreter =
  (plainOptions: RegExp): CommandRule =>
  (call) => {
    const { program, args } = call;
    const script = args.find(({ text }) => !plainOptions.test(text));
    if (!script?.text || script.text.startsWith("-")) return asked("code");
    return ofProject(`${program} ${script.text}`, call);
  };

export type SubRule = (call: CommandCall, name: string) => JudgedCommand;

/** `<program> <sub>`: the word right after the program or nothing, as `git -C <dir> push` would be read as `git <dir>`. */
export const bySub =
  (subs: Record<string, SubRule>, otherwise: SubRule): CommandRule =>
  (call) => {
    const [sub, ...args] = call.args;
    if (!sub || sub.head !== undefined || !plainSub.test(sub.text)) return asked("unread");
    const rule = Object.hasOwn(subs, sub.text) ? subs[sub.text] : undefined;
    return (rule ?? otherwise)({ ...call, args }, `${call.program} ${sub.text}`);
  };

export const each = <Value>(names: string, value: Value): Record<string, Value> =>
  Object.fromEntries(names.split(" ").map((name) => [name, value]));

const named: SubRule = (_call, name) => ({ name });
const askedSub =
  (risk: CommandRisk): SubRule =>
  () =>
    asked(risk);
const namedUnless =
  (options: RiskyOptions): SubRule =>
  ({ args }, name) => {
    const risk = riskOf(args, options);
    return risk ? asked(risk) : { name };
  };
const namedWhen =
  (first: string, risk: CommandRisk): SubRule =>
  ({ args }, name) =>
    !args[0] || first.split(" ").includes(args[0].text) ? { name } : asked(risk);

const gitSubs = bySub(
  {
    ...each(
      "status diff log show blame ls-files ls-tree rev-parse rev-list describe shortlog cat-file merge-base name-rev check-ignore for-each-ref diff-tree diff-index diff-files whatchanged count-objects",
      namedUnless({ "--output": "write", "--ext-diff": "code" }),
    ),
    grep: namedUnless({ "--open-files-in-pager": "code", "-O": "code" }),
    ...each("add commit", named),
    mv: namedUnless({ "--force": "loss", "-f": "loss" }),
    apply: namedUnless({ "--unsafe-paths": "write", "--directory": "write" }),
    merge: namedUnless({ "--abort": "loss" }),
    ...each("cherry-pick revert", namedUnless({ "--abort": "loss", "--skip": "loss" })),
    rebase: namedUnless({ "--exec": "code", "-x": "code", "--abort": "loss", "--skip": "loss" }),
    switch: namedUnless({ "--force": "loss", "-f": "loss", "--discard-changes": "loss", "-C": "loss" }),
    branch: namedUnless({
      "--delete": "loss",
      "-d": "loss",
      "-D": "loss",
      "--force": "loss",
      "-f": "loss",
      "-M": "loss",
      "-C": "loss",
    }),
    tag: namedUnless({ "--delete": "loss", "-d": "loss", "--force": "loss", "-f": "loss" }),
    reset: namedUnless({ "--hard": "loss", "--merge": "loss", "--keep": "loss" }),
    checkout: ({ args }, name) => {
      if (args[0]?.text !== "-b") return asked("loss");
      const risk = riskOf(args.slice(1), { "--force": "loss", "-f": "loss" });
      return risk ? asked(risk) : { name: `${name} -b` };
    },
    restore: ({ args }, name) => {
      const staged = args.some((arg) => ["--staged", "-S"].includes(arg.text));
      return staged && !riskOf(args, { "--worktree": "loss", "-W": "loss" }) ? { name } : asked("loss");
    },
    stash: namedWhen(
      "push save list show pop apply branch -u -m -k --include-untracked --message --keep-index",
      "loss",
    ),
    worktree: ({ args }, name) => (args[0]?.text === "list" ? { name: `${name} list` } : asked("loss")),
    reflog: namedWhen("show exists", "loss"),
    remote: namedWhen("-v --verbose get-url", "network"),
    ...each("clean rm gc prune filter-branch filter-repo update-ref replace", askedSub("loss")),
    ...each("fetch pull clone ls-remote submodule send-email", askedSub("network")),
  },
  askedSub("unknown"),
);
//? A repository outside the project brings its own settings, and `core.fsmonitor` there runs a program on `git status`.
const git: CommandRule = (call) => {
  const judged = gitSubs(call);
  return judged.risk || call.place.within ? judged : asked("code");
};

const githubReads: Record<string, string> = {
  pr: "view list diff checks status",
  issue: "view list status",
  run: "view list",
  release: "view list",
  repo: "view list",
  workflow: "view list",
  label: "list",
  search: "code commits issues prs repos",
};

const gh = bySub(
  {
    status: named,
    ...Object.fromEntries(
      Object.entries(githubReads).map(([group, verbs]) => [
        group,
        ({ args: [verb, ...args] }: CommandCall, name: string) => {
          if (!verb || verb.head !== undefined || !plainSub.test(verb.text)) return asked("unread");
          if (!verbs.split(" ").includes(verb.text)) return asked("network");
          // A URL or `<host>/<owner>/<repo>` sends the request to that host instead of GitHub.
          const elsewhere = args.some(({ text }) =>
            /:\/\/(?!github\.com\/)|@[\w.-]+:|(?:^|=)[\w.-]+\/[\w.-]+\/[\w.-]+$/i.test(text),
          );
          const risk = elsewhere ? "network" : riskOf(args, { "--web": "network", "-w": "network" });
          return risk ? asked(risk) : { name: `${name} ${verb.text}` };
        },
      ]),
    ),
  },
  askedSub("network"),
);

const docker = bySub(
  {
    ...each("ps images logs inspect version info stats top port diff history", named),
    compose: ({ args: [verb] }, name) =>
      verb && !verb.expands && "ps logs config ls top images version".split(" ").includes(verb.text)
        ? { name: `${name} ${verb.text}` }
        : asked("unknown"),
  },
  askedSub("unknown"),
);

/** Only reads, but from a cluster over the network: a session answer covers it by name, and it is never run unasked. */
const readsCluster: SubRule = ({ args }, name) => {
  const risk = riskOf(args, { "--post-renderer": "code" });
  return risk ? asked(risk) : { name, risk: "network" };
};
const kubectl = bySub(
  each("get describe logs top version explain api-resources api-versions cluster-info", readsCluster),
  askedSub("network"),
);
const helm = bySub(each("list ls status get history show template lint version", readsCluster), askedSub("network"));

const project =
  (options: RiskyOptions = {}): SubRule =>
  (call, name) =>
    ofProject(name, call, options);

const cargo = bySub(
  each("build check clippy test fmt doc tree metadata run bench", project({ "--config": "code", "-Z": "code" })),
  askedSub("network"),
);
const go = bySub(
  {
    ...each(
      "build test vet list fmt version",
      project({ "-exec": "code", "-toolexec": "code", "-vettool": "code", "-overlay": "code", "-modfile": "code" }),
    ),
    // `go run <module>@<version>` fetches what it runs.
    run: (call, name) =>
      call.args.some(({ text }) => text.includes("@"))
        ? asked("code")
        : ofProject(`${name} ${call.args[0]?.text}`, call),
  },
  askedSub("network"),
);

const make: CommandRule = (call) =>
  call.args.every(({ text }) => /^(?:-j\d*|-[sknB]|[\w.][\w./-]*)$/.test(text))
    ? ofProject(call.program, call)
    : asked("code");

const runsOthers = new Set(["akan", "bun", "bunx", "npx", "npm", "pnpm", "yarn", "node", "tsx", "git", "gh", "docker"]);
const isFile = (text: string) => /[\\/]|\.[cm]?[jt]sx?$/.test(text);

/** `bun run <target>` runs a package script, a file, or any program on PATH, so the target is judged for what it is. */
const runTarget = (call: CommandCall, name: string): JudgedCommand => {
  const words = after(call.args, /^(?:-b|--(?:bun|silent|smol|watch|hot|if-present))$/);
  const [target, ...behind] = words;
  if (!target?.text || target.head !== undefined || target.text.startsWith("-")) return asked("code");
  const own = `${name} ${target.text}`;
  const script = call.script(target.text, behind[0]?.text === "--" ? behind.slice(1) : behind);
  if (script?.risk) return script;
  if (isFile(target.text)) return ofProject(own, { ...call, args: words });
  const { name: inner, ...judged } = call.again(words);
  if (script && !(runsOthers.has(target.text) && judged.risk)) return { name: own };
  return { ...judged, ...(inner ? { name: `${name} ${inner}` } : {}) };
};

const runTool = (call: CommandCall, name: string, plain: RegExp): JudgedCommand => {
  const words = after(call.args, plain);
  const [tool] = words;
  if (!tool || tool.head !== undefined || !/^[\w.-]+$/.test(tool.text) || tool.text.startsWith("-"))
    return asked("code");
  if (!call.place.within || !call.place.tool(tool.text)) return asked("code");
  const { name: inner, ...judged } = call.again(words);
  return { ...judged, ...(inner ? { name: `${name} ${inner}` } : {}) };
};

/** `bun lint` starts the package script of that name where there is one, unless `--no-script` stands behind it. */
const scriptOrOwn: SubRule = (call, name) => {
  const option = call.args.find(({ text }) => text === "--no-script" || text === "--");
  const script = option?.text === "--no-script" ? undefined : call.script(name.slice(name.indexOf(" ") + 1), call.args);
  return script?.risk ? script : ofProject(name, call);
};

const bunSubs = bySub(
  {
    ...each("test build why", project()),
    ...each("lint fmt check", scriptOrOwn),
    run: runTarget,
    x: (call, name) => runTool(call, name, /^(?:-b|--bun|--silent)$/),
    pm: namedWhen("ls bin", "network"),
    ...each(
      "install i ci add a remove update upgrade audit outdated info link unlink patch create c init publish",
      askedSub("network"),
    ),
    ...each("exec repl", askedSub("code")),
  },
  (call, name) => {
    const program = name.slice(0, name.indexOf(" "));
    const target = { text: name.slice(program.length + 1), expands: false, quoted: false };
    return runTarget({ ...call, args: [target, ...call.args] }, program);
  },
);
const bun: CommandRule = (call) => {
  const first = call.args[0]?.text ?? "";
  if (/^(?:-[ep]|--eval|--print|-)$/.test(first)) return asked("code");
  return /^[./~]/.test(first) ? runTarget(call, call.program) : bunSubs(call);
};

const packageScript = (call: CommandCall, name: string, own?: string): JudgedCommand => {
  const end = call.args.findIndex(({ text }) => text === "--");
  const before = end < 0 ? call.args : call.args.slice(0, end);
  const behind = end < 0 ? [] : call.args.slice(end + 1);
  // Any other option can start the script of another package or with another shell.
  if (before.some(({ text }) => text.startsWith("-") && !/^(?:-s|--silent|--if-present)$/.test(text)))
    return asked("unread");
  const words = before.filter(({ text }) => !text.startsWith("-"));
  const target = own ?? words.shift()?.text;
  const script = target === undefined ? undefined : call.script(target, [...words, ...behind]);
  if (!script) return own ? ofProject(name, call) : asked("code");
  return script.risk ? script : { name: own ? name : `${name} ${target}` };
};
const npm = bySub(
  {
    ...each("test t", (call: CommandCall, name: string) => packageScript(call, name, "test")),
    start: (call, name) => packageScript(call, name, "start"),
    stop: (call, name) => packageScript(call, name, "stop"),
    ...each("run run-script", (call: CommandCall, name: string) => packageScript(call, name)),
    ...each("ls list why prefix root", named),
    ...each("exec x dlx create init", askedSub("code")),
  },
  (call, name) => {
    const script = name.slice(name.indexOf(" ") + 1);
    return !/^npm\b/.test(name) && call.script(script, []) ? packageScript(call, name, script) : asked("network");
  },
);

const akan = bySub(
  {
    ...each(
      "verify test sync sync-all sync-library sync-package lint lint-all typecheck build build-package build-ios build-android build-desktop script workflow quality doctor context guideline repair agent version logs studio dbup library-status plan-slice mcp-install create-application create-library create-package create-module create-service create-scalar create-view create-unit create-template create-ui create-crud-page create-migration add-field add-enum-field",
      project(),
    ),
    // Its arguments are page paths, so `/orders` is not a folder outside the project.
    preview: ({ place }, name) => (place.within ? { name } : asked("code")),
    start: project({ "--share": "network", "-s": "network", "--kill": "loss", "-k": "loss" }),
    // Both run what they are told: another agent with its own answers, and code read from the input.
    ...each("code console", askedSub("code")),
    ...each(
      "remove-application remove-library remove-package remove-module remove-scalar dbdown reset-registry",
      askedSub("loss"),
    ),
    ...each(
      "install-library update login logout tunnel download-env upload-env deploy-akan push-update publish-update register-binary upload-secret remove-secret",
      askedSub("network"),
    ),
  },
  askedSub("unknown"),
);

const sed: CommandRule = ({ program, args, place }) => {
  const scripts: ShellWord[] = [];
  const files: ShellWord[] = [];
  let inPlace = false;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (!word || mayBeAnyOption(word)) return asked("unread");
    const { text } = word;
    if (/^-[nErsuz]+$|^--(?:quiet|silent|regexp-extended|separate|null-data|unbuffered)$/.test(text)) continue;
    if (/^-i|^--in-place/.test(text)) {
      inPlace = true;
      if (text === "-i" && args[at + 1]?.text === "") at += 1;
    } else if (/^-[nErsuz]*e$|^--expression$/.test(text)) {
      const script = args[at + 1];
      if (!script) return asked("unread");
      scripts.push(script);
      at += 1;
    } else if (text.startsWith("-") && text !== "-") return asked("unread");
    else files.push(word);
  }
  if (!scripts.length) scripts.push(...files.splice(0, 1));
  if (!scripts.length || !scripts.every(({ text, expands }) => !expands && CodeCommandScripts.sedOnlyFilters(text)))
    return asked("unread");
  return inPlace && !files.every(place.writable) ? asked("write") : { name: program };
};

const awk: CommandRule = ({ program, args }) => {
  let at = 0;
  while (/^-[Fv]/.test(args[at]?.text ?? "")) at += args[at]?.text.length === 2 ? 2 : 1;
  const script = args[at];
  if (!script || script.expands || script.text.startsWith("-")) return asked("unread");
  return CodeCommandScripts.awkOnlyFilters(script.text) ? { name: program } : asked("code");
};

const handsOn: CommandRule = () => asked("code");

export const commandRules = new Map<string, CommandRule>(
  Object.entries({
    ...each(
      "ls pwd echo cat head tail wc cut tr nl tac rev paste column comm cmp diff basename dirname realpath readlink stat du df date true false sleep seq uname whoami id hostname which type whereis grep egrep fgrep jq od hexdump strings cksum md5 md5sum shasum sha1sum sha256sum ps lsof pgrep exit mktemp cd",
      reads,
    ),
    printf: readsUnless({ "-v": "code" }),
    test: readsUnless({ "-v": "code", "-R": "code" }),
    wait: readsUnless({ "-p": "code" }),
    set: ({ program, args }) =>
      args.every(({ text }) => /^(?:[-+][a-zA-Z]+|pipefail)$/.test(text)) ? { name: program } : asked("unread"),
    sort: readsUnless({ "--output": "write", "-o": "write", "--compress-program": "code" }),
    uniq: ({ program, args }) =>
      args.filter(({ text }) => !text.startsWith("-")).length > 1 ? asked("write") : { name: program },
    file: readsUnless({ "--compile": "write", "-C": "write" }),
    tree: readsUnless({ "-o": "write", "-R": "write" }),
    rg: readsUnless({ "--pre": "code", "--hostname-bin": "code" }),
    ...each("fd fdfind", readsUnless({ "--exec": "code", "-x": "code", "--exec-batch": "code", "-X": "code" })),
    find: ({ program, args }) => {
      const risk = riskOf(args, {
        "-delete": "loss",
        ...each("-exec -execdir -ok -okdir", "code" as const),
        ...each("-fprint -fprint0 -fprintf -fls", "write" as const),
      });
      return risk ? { risk, once: true } : { name: program };
    },
    sed,
    ...each("awk gawk mawk nawk", awk),
    ...each("mkdir touch cp mv ln chmod rmdir tee", writesInside),
    git,
    gh,
    docker,
    kubectl,
    helm,
    cargo,
    go,
    make,
    bun,
    bunx: (call) => runTool(call, call.program, /^(?:-b|--bun|--silent)$/),
    npx: (call) => runTool(call, call.program, /^(?:-y|--yes|--no|--no-install|--offline)$/),
    ...each("npm pnpm yarn", npm),
    akan,
    ...each(
      "node nodejs",
      interpreter(/^--(?:test|check|enable-source-maps|no-warnings|watch|max-old-space-size=\d+)$/),
    ),
    ...each("python python2 python3 pypy pypy3", interpreter(/^-[uBOIEsSq]+$/)),
    ...each("tsx ts-node ruby perl php", interpreter(/^(?!)/)),
    ...each(
      "concurrently cross-env cross-env-shell nodemon npm-run-all run-s run-p dotenv dotenvx env-cmd onchange chokidar wait-on execa zx shx",
      handsOn,
    ),
    ...each("unlink shred truncate dd rimraf del del-cli srm", () => asked("loss")),
    ...each(
      "dig nslookup host whois ping traceroute openssl aws gcloud az gsutil http https xh httpie aria2c lftp tftp mosh rclone brew pip pip3 pipx uv uvx poetry gem bundle composer apt apt-get yum dnf apk terraform mail sendmail ngrok cloudflared",
      () => asked("network"),
    ),
  } satisfies Record<string, CommandRule>),
);

/** `--version` or `--help` and nothing else; what a short option means is known only for a program with a rule. */
export const asksAboutItself = (args: ShellWord[], { ruled, installed }: { ruled: boolean; installed: boolean }) => {
  const [only, ...others] = args;
  if (!only || others.length) return false;
  if (only.text === "--version") return true;
  return ruled ? selfFlags.has(only.text) : installed && only.text === "--help";
};
