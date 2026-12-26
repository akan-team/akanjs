import { isRecord } from "akanjs/common";
import type { CodeAgentCommand, CodeAgentEvent, CodeAgentReply, CodeAgentRequest } from "../wire";
import type { CodeAgent } from "./CodeAgent";
import { parseJsonLine } from "./jsonLines";

const isRequestFrame = (frame: unknown): frame is CodeAgentRequest & { auth?: unknown } => isRecord(frame);

// stdout carries only frames because `consoleToStderr` was imported before the engine (Bun's console bypasses it).
export class CodeAgentRpcHost {
  readonly #agent: CodeAgent;
  #write: ((line: string) => void) | null;
  #buffer = "";
  #started = false;
  #draining: boolean = false;
  #resolveShutdown: () => void = () => {};
  readonly shutdown = new Promise<void>((resolve) => {
    this.#resolveShutdown = resolve;
  });

  constructor(agent: CodeAgent, write: ((line: string) => void) | null = (line) => process.stdout.write(line)) {
    this.#agent = agent;
    this.#write = write;
  }

  async serve(input: AsyncIterable<Uint8Array> = process.stdin) {
    this.start();
    const decoder = new TextDecoder();
    const chunks = input[Symbol.asyncIterator]();
    const shutdown = this.shutdown.then(() => undefined);
    for (;;) {
      const next = await Promise.race([chunks.next(), shutdown]);
      if (!next) {
        // The command asked for the end, so input still open must not hold the process: a host may close it late.
        void chunks.return?.();
        if (input === process.stdin) process.stdin.unref?.();
        return;
      }
      if (next.done) break;
      await this.feed(decoder.decode(next.value, { stream: true }));
    }
    //* A drain outlives the input that asked for it; input that ends unasked is a host that died, and stops all.
    if (this.#draining) return await this.shutdown;
    await this.#agent.abort({ all: true }).catch(() => {});
  }

  start() {
    if (this.#started) return;
    this.#started = true;
    this.#agent.on((event) => this.#emit(event));
    this.#agent.announce();
  }

  //* Frames with no client attached are dropped; the next client catches up with `get_state { sinceSeq }`.
  attach(write: ((line: string) => void) | null) {
    this.#write = write;
    this.#buffer = "";
  }

  async feed(text: string) {
    this.#buffer += text;
    let index = this.#buffer.indexOf("\n");
    while (index >= 0) {
      const line = this.#buffer.slice(0, index).trim();
      this.#buffer = this.#buffer.slice(index + 1);
      if (line) await this.#handle(line);
      index = this.#buffer.indexOf("\n");
    }
  }

  async #handle(line: string) {
    const request = parseJsonLine<unknown>(line);
    if (!isRequestFrame(request))
      return this.#emit({ type: "error", message: "malformed command frame", fatal: false, seq: -1 });
    // A client that always opens with its token still connects where none is asked for.
    if ("auth" in request && !request.command) return this.#reply({ type: "reply", id: "auth", ok: true });
    try {
      this.#reply({ type: "reply", id: request.id, ok: true, data: await this.#run(request.command, request.id) });
    } catch (error) {
      this.#reply({ type: "reply", id: request.id, ok: false, error: String(error) });
    }
    //* After the reply, so a socket transport that closes on shutdown has already written the acknowledgement.
    if (request.command?.type === "shutdown" && !request.command.drain) this.#resolveShutdown();
  }

  // In the background: `abort { all: true }` has to stay reachable while the tasks finish.
  #drain() {
    if (this.#draining) return;
    this.#draining = true;
    void this.#agent.background
      .drain()
      .catch(() => {})
      .finally(() => {
        this.#agent.dispose();
        this.#resolveShutdown();
      });
  }

  // `prompt` replies on acceptance, not completion, so the client can still send `abort` while the turn runs.
  async #run(command: CodeAgentCommand, requestId: string): Promise<unknown> {
    switch (command.type) {
      case "prompt":
        void this.#agent
          .prompt(command.message, command.images, requestId, command.deliverAs)
          .catch((error: unknown) => this.#emit({ type: "error", message: String(error), fatal: false, seq: -1 }));
        return { accepted: true };
      case "answer":
        return { handled: await this.#agent.answer(command.questionId, command.answer) };
      case "approve":
        return { handled: await this.#agent.approve(command.approvalId, command.approved, command.remember) };
      case "abort":
        return { aborted: true, stopped: await this.#agent.abort({ all: !!command.all }) };
      case "task_stop":
        return { stopped: await this.#agent.background.stop(command.taskId) };
      case "compact":
        await this.#agent.compact(command.instructions);
        return { compacted: true };
      case "set_model":
        await this.#agent.setModel({ provider: command.provider, id: command.modelId });
        return await this.#agent.state();
      case "set_effort":
        this.#agent.setEffort(command.effort);
        return await this.#agent.state();
      case "set_name":
        this.#agent.setName(command.name);
        return await this.#agent.state();
      case "set_auto_compact":
        this.#agent.setAutoCompactAt(command.percent, command.tokens);
        return await this.#agent.state();
      case "fork":
        return this.#agent.fork(command.name, command.entryId);
      case "new_session":
        await this.#agent.newSession();
        return await this.#agent.state();
      case "catalogue":
        return this.#agent.catalogue();
      case "sessions":
        return this.#agent.sessions();
      case "mcp_status":
        return this.#agent.mcpServers();
      case "get_state":
        return await this.#agent.state(command.sinceSeq === undefined ? {} : { sinceSeq: command.sinceSeq });
      case "shutdown":
        if (command.drain) {
          this.#drain();
          return { shutdown: true, draining: true };
        }
        this.#agent.dispose();
        return { shutdown: true };
      default: {
        const unknown = command as { type?: string };
        throw new Error(`Unsupported command: ${unknown.type ?? "unknown"}`);
      }
    }
  }

  #emit(event: CodeAgentEvent) {
    this.#write?.(`${JSON.stringify({ type: "event", event })}\n`);
  }

  #reply(reply: CodeAgentReply) {
    this.#write?.(`${JSON.stringify(reply)}\n`);
  }
}
