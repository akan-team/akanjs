export interface ShellWord {
  text: string;
  /** Holds a variable, a substitution or a brace list, so what the program gets is not what is written. */
  expands: boolean;
  quoted: boolean;
  /** What is written before the first part the shell replaces (a glob too); absent when it replaces nothing. */
  head?: string;
}

export interface ShellCommand {
  words: ShellWord[];
  /** How many subshells and substitutions it stands in: a `cd` there does not reach the commands around it. */
  depth: number;
  andThen: boolean;
}

export type CommandRisk = "code" | "loss" | "network" | "write" | "wrapper" | "unknown" | "unread";

type Redirect = "read" | "here" | "write" | "dup";

// Reads a shell line only as far as it is sure of: anything it does not model answers `undefined`, and the caller asks.
export class CodeAgentCommandLine {
  static readonly networkClients = [
    "curl",
    "wget",
    "nc",
    "ncat",
    "netcat",
    "socat",
    "telnet",
    "ssh",
    "scp",
    "sftp",
    "rsync",
    "ftp",
  ];
  static readonly wrappers = [
    "sudo",
    "env",
    "command",
    "exec",
    "nohup",
    "time",
    "timeout",
    "nice",
    "watch",
    "stdbuf",
    "xargs",
  ];
  // A wrapper or a shell runs whatever it is handed, so its name says nothing; `rm` and what leaves the machine cannot be undone.
  static readonly alwaysAsked = new Map<string, CommandRisk>([
    ...CodeAgentCommandLine.networkClients.map((name) => [name, "network"] as const),
    ...CodeAgentCommandLine.wrappers.map((name) => [name, "wrapper"] as const),
    ...["sh", "bash", "zsh", "dash", "ksh", "fish"].map((name) => [name, "wrapper"] as const),
    ...["eval", "builtin", "source", ".", "trap", "alias", "coproc"].map((name) => [name, "wrapper"] as const),
    ...["export", "declare", "typeset", "readonly", "git config"].map((name) => [name, "wrapper"] as const),
    ["rm", "loss"],
    ...[
      "git push",
      "npm publish",
      "pnpm publish",
      "yarn publish",
      "yarn npm",
      "bun publish",
      "cargo publish",
      "changeset publish",
    ].map((name) => [name, "network"] as const),
    ["docker push", "network"],
    ["gh api", "network"],
  ]);
  // A variable in front of a command can change what that command runs, so only these are read past.
  static readonly harmlessVariables = new Set([
    "CI",
    "NODE_ENV",
    "FORCE_COLOR",
    "NO_COLOR",
    "TZ",
    "LANG",
    "LC_ALL",
    "TERM",
    "DEBUG",
    "PORT",
  ]);
  static readonly #assignment = /^([A-Za-z_]\w*)(\+?=)(.*)$/s;
  static readonly #plainValue = /^[\w@%+.,:/*-]*$/;
  // bash opens a redirection to `/dev/tcp/<host>/<port>` or `/dev/udp/…` as a connection, not a file.
  static readonly #socketPath = /^\/+dev\/+(?:tcp|udp)\//i;
  static readonly #redirectOperator = /^(?:<<<|<<|<>|<&|<|>>|>&|>\||>)/;

  readonly #line: string;
  readonly #depth: number;
  readonly #commands: ShellCommand[] = [];
  #at: number;
  #words: ShellWord[] = [];
  #word: ShellWord | undefined;
  /** The word's text with every quoted character blanked, so a quoted brace or star is not taken for a live one. */
  #bare = "";
  #redirect: Redirect | undefined;

  private constructor(line: string, at = 0, depth = 0) {
    this.#line = line;
    this.#at = at;
    this.#depth = depth;
  }

  static read(line: string): ShellCommand[] | undefined {
    const parsed = new CodeAgentCommandLine(line);
    if (!parsed.#read()) return undefined;
    return parsed.#commands.length ? parsed.#commands : undefined;
  }

  /** A package script as its runner starts it: the words of the call stand behind the script's text. */
  static readScript(text: string, passed: ShellWord[]): ShellCommand[] | undefined {
    const places = new Map(passed.map((word, at) => [`\u0001${at}\u0001`, word]));
    const commands = CodeAgentCommandLine.read([text, ...places.keys()].join(" "))?.map((command) => ({
      ...command,
      words: command.words.map((word) => places.get(word.text) ?? word),
    }));
    return commands?.some(({ words }) => words.some((word) => word.text.includes("\u0001"))) ? undefined : commands;
  }

  static parse(line: string): string[][] | undefined {
    return CodeAgentCommandLine.read(line)?.map(({ words }) => words.map((word) => word.text));
  }

  static #harmless(word: ShellWord) {
    const [, name = "", operator, value = ""] = CodeAgentCommandLine.#assignment.exec(word.text) ?? [];
    if (operator !== "=" || word.quoted || word.expands) return false;
    return CodeAgentCommandLine.harmlessVariables.has(name) && CodeAgentCommandLine.#plainValue.test(value);
  }

  static #braceList(bare: string) {
    const open = bare.indexOf("{");
    const close = bare.lastIndexOf("}");
    return open >= 0 && close > open && /,|\.\./.test(bare.slice(open, close)) ? open : -1;
  }

  #read(close?: ")"): boolean {
    while (this.#at < this.#line.length) {
      const char = this.#line[this.#at] ?? "";
      if (char === close) {
        this.#at += 1;
        return this.#endCommand();
      }
      if (!this.#step(char)) return false;
    }
    return close === undefined && this.#endCommand();
  }

  #step(char: string): boolean {
    const next = this.#line[this.#at + 1];
    switch (char) {
      case " ":
      case "\t":
        this.#at += 1;
        return this.#endWord();
      case "\n":
      case ";":
        this.#at += 1;
        return this.#endCommand();
      case "&":
        if (next === ">") {
          this.#at += 1;
          return this.#endWord() && this.#redirection();
        }
        this.#at += next === "&" ? 2 : 1;
        return this.#endCommand(next === "&");
      case "|":
        this.#at += next === "|" || next === "&" ? 2 : 1;
        return this.#endCommand();
      case "(":
        if (this.#word) return false;
        this.#at += 1;
        return this.#endCommand() && this.#nested();
      case "<":
      case ">":
        return this.#redirection();
      case "'":
        return this.#single();
      case '"':
        return this.#double();
      case "$":
        return this.#dollar();
      case ")":
      case "`":
        return false;
      case "\\":
        if (next === undefined) return false;
        this.#at += 2;
        if (next === "\n") return true;
        this.#quote(next);
        return true;
      case "#":
        if (this.#word) break;
        while (this.#at < this.#line.length && this.#line[this.#at] !== "\n") this.#at += 1;
        return true;
    }
    this.#at += 1;
    this.#append(char);
    return true;
  }

  #append(text: string) {
    this.#word ??= { text: "", expands: false, quoted: false };
    if (/^[*?[]$/.test(text)) this.#word.head ??= this.#word.text;
    this.#word.text += text;
    this.#bare += text;
  }

  #quote(text = "") {
    this.#word ??= { text: "", expands: false, quoted: false };
    this.#word.quoted = true;
    this.#word.text += text;
    this.#bare += "\0".repeat(text.length);
  }

  #expand() {
    this.#append("");
    if (!this.#word) return;
    this.#word.expands = true;
    this.#word.head ??= this.#word.text;
  }

  #endWord(): boolean {
    const word = this.#word;
    const redirect = this.#redirect;
    if (!word) return true;
    const braces = CodeAgentCommandLine.#braceList(this.#bare);
    if (braces >= 0) {
      word.expands = true;
      const before = word.text.slice(0, braces);
      if (word.head === undefined || before.length < word.head.length) word.head = before;
    }
    this.#word = undefined;
    this.#bare = "";
    if (!redirect) {
      this.#words.push(word);
      return true;
    }
    this.#redirect = undefined;
    if (redirect === "here") return true;
    if (word.expands) return false;
    if (redirect === "read") return !CodeAgentCommandLine.#socketPath.test(word.text);
    // A file written through a redirection is outside what a command's name covers, wherever the file is.
    return redirect === "dup" ? /^(?:\d+|-)$/.test(word.text) : word.text === "/dev/null";
  }

  #endCommand(andThen = false): boolean {
    if (!this.#endWord() || this.#redirect) return false;
    const from = this.#words.findIndex((word) => !CodeAgentCommandLine.#assignment.test(word.text));
    const assigned = from < 0 ? this.#words : this.#words.slice(0, from);
    if (!assigned.every((word) => CodeAgentCommandLine.#harmless(word))) return false;
    if (from >= 0) this.#commands.push({ words: this.#words.slice(from), depth: this.#depth, andThen });
    this.#words = [];
    return true;
  }

  #redirection(): boolean {
    if (this.#word && !this.#word.expands && !this.#word.quoted && /^\d+$/.test(this.#word.text)) {
      this.#word = undefined;
      this.#bare = "";
    } else if (!this.#endWord()) return false;
    const operator = CodeAgentCommandLine.#redirectOperator.exec(this.#line.slice(this.#at, this.#at + 3))?.[0] ?? "";
    this.#at += operator.length;
    if (!operator || operator === "<<" || this.#redirect || this.#line[this.#at] === "(") return false;
    if (operator === "<<<") this.#redirect = "here";
    else if (operator === "<") this.#redirect = "read";
    else this.#redirect = operator.endsWith("&") ? "dup" : "write";
    return true;
  }

  #single(): boolean {
    const end = this.#line.indexOf("'", this.#at + 1);
    if (end < 0) return false;
    this.#quote(this.#line.slice(this.#at + 1, end));
    this.#at = end + 1;
    return true;
  }

  #double(): boolean {
    this.#at += 1;
    this.#quote();
    while (this.#at < this.#line.length) {
      const char = this.#line[this.#at] ?? "";
      if (char === '"') {
        this.#at += 1;
        return true;
      }
      if (char === "`") return false;
      if (char === "$") {
        if (!this.#dollar()) return false;
        continue;
      }
      if (char !== "\\") {
        this.#at += 1;
        this.#quote(char);
        continue;
      }
      const next = this.#line[this.#at + 1];
      if (next === undefined) return false;
      this.#at += 2;
      if (next !== "\n") this.#quote('$`"\\'.includes(next) ? next : `\\${next}`);
    }
    return false;
  }

  #dollar(): boolean {
    const rest = this.#line.slice(this.#at + 1);
    // `$((…))` is arithmetic, and `$'…'` decodes escapes into characters this reader would not see.
    if (rest.startsWith("((") || rest.startsWith("'") || rest.startsWith('"')) return false;
    if (rest.startsWith("(")) {
      this.#at += 2;
      this.#expand();
      return this.#nested();
    }
    if (rest.startsWith("{")) {
      const end = rest.indexOf("}");
      if (end < 0 || /[$`]/.test(rest.slice(1, end))) return false;
      this.#at += end + 2;
      this.#expand();
      return true;
    }
    const name = /^(?:\w+|[?!#@*$-])/.exec(rest)?.[0];
    this.#at += 1 + (name?.length ?? 0);
    if (name) this.#expand();
    else this.#append("$");
    return true;
  }

  #nested(): boolean {
    const inner = new CodeAgentCommandLine(this.#line, this.#at, this.#depth + 1);
    const read = inner.#read(")");
    this.#at = inner.#at;
    this.#commands.push(...inner.#commands);
    return read;
  }
}
