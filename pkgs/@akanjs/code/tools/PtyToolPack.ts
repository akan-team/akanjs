import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type CodeSandboxMode, OsSandbox } from "../agent/OsSandbox";

export interface PtySessionInfo {
  id: string;
  name: string;
  command: string;
  cwd: string;
  pid: number;
  running: boolean;
  exitCode: number | null;
  startedAt: number;
  bytes: number;
}

interface ManagedShell {
  id: string;
  name: string;
  command: string;
  cwd: string;
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  output: string;
  exitCode: number | null;
  startedAt: number;
  listeners: Set<(chunk: string, exited?: number | null) => void>;
}

const maxBufferChars = 256_000;

export class PtySessionManager {
  readonly #shells = new Map<string, ManagedShell>();
  readonly #defaultCwd: string;
  readonly #sandboxMode: CodeSandboxMode | undefined;
  readonly #workspaceRoot: string;

  constructor(defaultCwd: string, options: { workspaceRoot?: string; sandboxMode?: CodeSandboxMode } = {}) {
    this.#defaultCwd = path.resolve(defaultCwd);
    this.#workspaceRoot = path.resolve(options.workspaceRoot ?? defaultCwd);
    this.#sandboxMode = options.sandboxMode;
  }

  start(command: string, options: { cwd?: string; name?: string } = {}): PtySessionInfo {
    const id = randomUUID().slice(0, 8);
    const cwd = options.cwd ? path.resolve(this.#defaultCwd, options.cwd) : this.#defaultCwd;
    let argv: string[] = ["bash", "-lc", command];
    if (this.#sandboxMode) {
      const wrapped = OsSandbox.wrap(command, { mode: this.#sandboxMode, workspaceRoot: this.#workspaceRoot });
      if (
        !wrapped.wrapped &&
        this.#sandboxMode !== "danger-full-access" &&
        process.env.AKAN_CODE_SANDBOX_ALLOW_FALLBACK !== "1"
      ) {
        throw new Error(`OS sandbox (${this.#sandboxMode}) unavailable: ${wrapped.reason ?? "no backend"}`);
      }
      argv = wrapped.argv;
    }
    const proc = Bun.spawn(argv, {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const shell: ManagedShell = {
      id,
      name: options.name ?? command.slice(0, 40),
      command,
      cwd,
      proc,
      output: "",
      exitCode: null,
      startedAt: Date.now(),
      listeners: new Set(),
    };
    this.#shells.set(id, shell);
    void this.#pipeStream(shell, proc.stdout);
    void this.#pipeStream(shell, proc.stderr);
    void proc.exited.then((code) => {
      shell.exitCode = code;
      for (const listener of shell.listeners) listener("", code);
    });
    return this.#infoOf(shell);
  }

  read(
    id: string,
    options: { offset?: number; maxBytes?: number } = {},
  ): { text: string; nextOffset: number; info?: PtySessionInfo } {
    const shell = this.#shells.get(id);
    if (!shell) return { text: `No shell session "${id}".`, nextOffset: 0 };
    const start = Math.max(0, options.offset ?? 0);
    const max = Math.max(256, options.maxBytes ?? 16_384);
    const slice = shell.output.slice(start, start + max);
    return { text: slice, nextOffset: start + slice.length, info: this.#infoOf(shell) };
  }

  write(id: string, input: string, newline = true): string {
    const shell = this.#shells.get(id);
    if (!shell) return `No shell session "${id}".`;
    if (shell.exitCode !== null) return `Shell "${id}" already exited with code ${shell.exitCode}.`;
    shell.proc.stdin.write(newline ? `${input}\n` : input);
    return `Sent ${input.length} byte(s) to shell "${id}".`;
  }

  stop(id: string): string {
    const shell = this.#shells.get(id);
    if (!shell) return `No shell session "${id}".`;
    if (shell.exitCode === null) {
      try {
        shell.proc.kill("SIGTERM");
      } catch {
        return `Stopped shell "${id}" (${shell.name}).`;
      }
    }
    return `Stopped shell "${id}" (${shell.name}).`;
  }

  list(): PtySessionInfo[] {
    return [...this.#shells.values()].map((shell) => this.#infoOf(shell));
  }

  async monitor(
    id: string,
    options: { readyPattern?: string; timeoutMs?: number; onMatch?: (reason: string) => void } = {},
  ): Promise<{ matched: boolean; reason: string; snippet: string }> {
    const shell = this.#shells.get(id);
    if (!shell) return { matched: false, reason: `No shell session "${id}".`, snippet: "" };
    let regex: RegExp | undefined;
    if (options.readyPattern) {
      try {
        regex = new RegExp(options.readyPattern);
      } catch (error) {
        return {
          matched: false,
          reason: `Invalid readyPattern regex: ${error instanceof Error ? error.message : String(error)}`,
          snippet: "",
        };
      }
    }
    if (regex?.test(shell.output)) {
      const reason = `Shell "${id}" matched /${options.readyPattern}/`;
      options.onMatch?.(reason);
      return { matched: true, reason, snippet: shell.output.slice(-600) };
    }
    if (shell.exitCode !== null) {
      const reason = `Shell "${id}" exited with code ${shell.exitCode}`;
      options.onMatch?.(reason);
      return { matched: true, reason, snippet: shell.output.slice(-600) };
    }
    const timeoutMs = Math.max(50, Math.min(options.timeoutMs ?? 15_000, 120_000));
    return await new Promise((resolve) => {
      const finish = (matched: boolean, reason: string) => {
        clearTimeout(timer);
        shell.listeners.delete(onEvent);
        if (matched) options.onMatch?.(reason);
        resolve({ matched, reason, snippet: shell.output.slice(-600) });
      };
      const onEvent = (_chunk: string, exited?: number | null) => {
        if (regex?.test(shell.output)) return finish(true, `Shell "${id}" matched /${options.readyPattern}/`);
        if (typeof exited === "number") return finish(true, `Shell "${id}" exited with code ${exited}`);
      };
      const timer = setTimeout(() => finish(false, `Monitor timed out after ${timeoutMs}ms`), timeoutMs);
      shell.listeners.add(onEvent);
    });
  }

  dispose() {
    for (const shell of this.#shells.values()) {
      if (shell.exitCode === null) {
        try {
          shell.proc.kill("SIGTERM");
        } catch {}
      }
    }
    this.#shells.clear();
  }

  async #pipeStream(shell: ManagedShell, stream: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream) {
        const text = decoder.decode(chunk, { stream: true });
        shell.output += text;
        if (shell.output.length > maxBufferChars) shell.output = shell.output.slice(-maxBufferChars);
        for (const listener of shell.listeners) listener(text);
      }
    } catch {
      return;
    }
  }

  #infoOf(shell: ManagedShell): PtySessionInfo {
    return {
      id: shell.id,
      name: shell.name,
      command: shell.command,
      cwd: shell.cwd,
      pid: shell.proc.pid,
      running: shell.exitCode === null,
      exitCode: shell.exitCode,
      startedAt: shell.startedAt,
      bytes: shell.output.length,
    };
  }
}

export interface PtyToolPackOptions {
  cwd: string;
  workspaceRoot?: string;
  sandboxMode?: CodeSandboxMode;
  enabled: boolean;
  onNotice?: (message: string) => void;
}

export class PtyToolPack {
  static readonly toolNames = ["shell_start", "shell_read", "shell_write", "shell_stop", "shell_list", "monitor_start"];

  readonly manager: PtySessionManager;
  readonly #options: PtyToolPackOptions;

  constructor(options: PtyToolPackOptions) {
    this.#options = options;
    this.manager = new PtySessionManager(options.cwd, {
      ...(options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : {}),
      ...(options.sandboxMode ? { sandboxMode: options.sandboxMode } : {}),
    });
  }

  names(): string[] {
    return this.#options.enabled ? [...PtyToolPack.toolNames] : [];
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return { name: "akan-pty-tools", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  dispose() {
    this.manager.dispose();
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: "shell_start",
      label: "Start background shell",
      description: "Start a persistent background process (dev server, watcher, REPL) and return its shellId.",
      promptSnippet: "shell_start: launch a persistent background shell process",
      parameters: Type.Object({
        command: Type.String(),
        cwd: Type.Optional(Type.String()),
        name: Type.Optional(Type.String()),
      }),
      execute: async (_id, params) => {
        const info = this.manager.start(params.command, {
          ...(params.cwd ? { cwd: params.cwd } : {}),
          ...(params.name ? { name: params.name } : {}),
        });
        return {
          content: [{ type: "text", text: `Started shell ${info.id} (pid ${info.pid}): ${info.name}` }],
          details: undefined,
        };
      },
    });

    pi.registerTool({
      name: "shell_read",
      label: "Read shell output",
      description: "Read buffered stdout/stderr from a persistent background shell.",
      promptSnippet: "shell_read: read output from a background shell",
      parameters: Type.Object({
        shellId: Type.String(),
        offset: Type.Optional(Type.Number()),
        maxBytes: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params) => {
        const res = this.manager.read(params.shellId, {
          ...(params.offset !== undefined ? { offset: params.offset } : {}),
          ...(params.maxBytes !== undefined ? { maxBytes: params.maxBytes } : {}),
        });
        const status = res.info
          ? `status=${res.info.running ? "running" : `exited(${res.info.exitCode})`} nextOffset=${res.nextOffset}`
          : "not-found";
        return { content: [{ type: "text", text: `[${status}]\n${res.text}` }], details: undefined };
      },
    });

    pi.registerTool({
      name: "shell_write",
      label: "Write to shell",
      description: "Send stdin input to a running background shell.",
      promptSnippet: "shell_write: send input to a background shell",
      parameters: Type.Object({
        shellId: Type.String(),
        input: Type.String(),
        newline: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params) => ({
        content: [{ type: "text", text: this.manager.write(params.shellId, params.input, params.newline ?? true) }],
        details: undefined,
      }),
    });

    pi.registerTool({
      name: "shell_stop",
      label: "Stop shell",
      description: "Terminate a background shell process.",
      promptSnippet: "shell_stop: terminate a background shell",
      parameters: Type.Object({ shellId: Type.String() }),
      execute: async (_id, params) => ({
        content: [{ type: "text", text: this.manager.stop(params.shellId) }],
        details: undefined,
      }),
    });

    pi.registerTool({
      name: "shell_list",
      label: "List shells",
      description: "List all active and exited background shell processes.",
      promptSnippet: "shell_list: list background shell sessions",
      parameters: Type.Object({}),
      execute: async () => {
        const items = this.manager.list();
        const text = items.length
          ? items
              .map((s) => `- ${s.id} [${s.running ? "running" : `exit ${s.exitCode}`}] pid=${s.pid} ${s.name}`)
              .join("\n")
          : "No background shells.";
        return { content: [{ type: "text", text }], details: undefined };
      },
    });

    pi.registerTool({
      name: "monitor_start",
      label: "Monitor shell",
      description: "Wait until a background shell matches readyPattern or exits, without busy-polling.",
      promptSnippet: "monitor_start: event-driven wait for shell readiness or exit",
      parameters: Type.Object({
        shellId: Type.String(),
        readyPattern: Type.Optional(Type.String({ description: "RegExp string to watch for in output." })),
        timeoutMs: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params) => {
        const result = await this.manager.monitor(params.shellId, {
          ...(params.readyPattern ? { readyPattern: params.readyPattern } : {}),
          ...(params.timeoutMs ? { timeoutMs: params.timeoutMs } : {}),
          ...(this.#options.onNotice ? { onMatch: this.#options.onNotice } : {}),
        });
        return { content: [{ type: "text", text: `${result.reason}\n${result.snippet}` }], details: undefined };
      },
    });
  }
}
