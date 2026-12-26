import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "@akanjs/devkit/test/testHelpers";
import type { CodeAgentEvent } from "../wire";

type Sse = [string, unknown][];

const opening = (id: string): [string, unknown] => [
  "message_start",
  {
    type: "message_start",
    message: {
      id,
      type: "message",
      role: "assistant",
      model: "stub",
      content: [],
      stop_reason: null,
      usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 40, cache_creation_input_tokens: 10 },
    },
  },
];
const closing = (stop: string): Sse => [
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  ["message_delta", { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 20 } }],
  ["message_stop", { type: "message_stop" }],
];
const toolCall = (id: string, name: string, input: unknown): Sse => [
  opening(id),
  [
    "content_block_start",
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `tu_${id}`, name, input: {} } },
  ],
  [
    "content_block_delta",
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  ],
  ...closing("tool_use"),
];
const reply = (id: string, text: string): Sse => [
  opening(id),
  ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
  ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
  ...closing("end_turn"),
];

interface StubRequest {
  messages: { role: string; content: unknown }[];
  system?: { text: string }[];
}

const script = (body: StubRequest): Sse => {
  const results = body.messages.filter(
    (message) => Array.isArray(message.content) && message.content.some((part) => part.type === "tool_result"),
  ).length;
  const last = JSON.stringify(body.messages.findLast((message) => message.role === "user")?.content ?? "");
  if (last.includes("slow") && results === 0) return toolCall("s", "bash", { command: "sleep 30" });
  if (last.includes("what did I ask")) return reply("m", `${body.messages.length} messages so far`);
  if (results === 0) return toolCall("w", "write", { path: "note.txt", content: "hello office\n" });
  if (results === 1) return toolCall("b", "bash", { command: "wc -c note.txt" });
  if (results === 2) return toolCall("r", "read", { path: "note.txt" });
  return reply("t", "Wrote note.txt.");
};

let server: ReturnType<typeof Bun.serve>;
let base = "";
const requests: StubRequest[] = [];

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), "akan-office-e2e-"));
  for (const dir of ["files", "home", "codeHome", "sessions", "tmp"]) mkdirSync(path.join(base, dir));
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as StubRequest;
      requests.push(body);
      const events = script(body)
        .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
        .join("");
      return new Response(events, { headers: { "content-type": "text/event-stream" } });
    },
  });
});

afterAll(() => {
  void server.stop(true);
  TestFolders.removeNow(base);
});

const at = (dir: string) => path.join(base, dir);
const spawnOffice = (args: string[]) =>
  Bun.spawn(
    ["bun", path.join(import.meta.dir, "office.ts"), ...args, "-d", at("sessions"), "-m", "anthropic/claude-haiku-5-5"],
    {
      cwd: at("files"),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: at("home"),
        TMPDIR: at("tmp"),
        AKAN_CODE_HOME: at("codeHome"),
        AKAN_CODE_PROXY_URL: `http://127.0.0.1:${server.port}`,
        AKAN_CODE_PROXY_TOKEN: "stub-token",
        AKAN_CODE_PROXY_PROVIDERS: "anthropic",
        // Bun's own transpiler cache under HOME belongs to the runtime; a compiled binary writes none.
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        // The bash tool looks for Git Bash under these, and Windows programs need SystemRoot to start.
        ...(process.platform === "win32"
          ? { ProgramFiles: process.env.ProgramFiles ?? "", SystemRoot: process.env.SystemRoot ?? "" }
          : {}),
      },
    },
  );
const framesOf = (text: string) =>
  text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CodeAgentEvent);
const readUntil = async (reader: ReadableStreamDefaultReader<Uint8Array>, mark: string, seen = { text: "" }) => {
  while (!seen.text.includes(mark)) {
    const { value, done } = await reader.read();
    if (done) break;
    seen.text += new TextDecoder().decode(value);
  }
  return seen;
};

describe("akan-office", () => {
  test("runs a turn in a plain folder, writes only what the model wrote, and resumes it", async () => {
    const first = spawnOffice(["make a note", "--json"]);
    const frames = framesOf(await new Response(first.stdout).text());
    expect(await first.exited).toBe(0);
    const session = frames.find((frame) => frame.type === "session");
    const sessionId = session?.type === "session" ? session.info.sessionId : "";
    expect(session?.type === "session" && session.info.tools).not.toContain("akan_verify");
    expect(
      frames.filter((frame) => frame.type === "tool_end").map((frame) => frame.type === "tool_end" && frame.outcome),
    ).toEqual(["ok", "ok", "ok"]);
    expect(frames.find((frame) => frame.type === "turn_end")).toMatchObject({
      stopReason: "done",
      usage: { input: 400, output: 80, cacheRead: 160, cacheWrite: 40, model: { provider: "anthropic" } },
    });
    expect(requests[0]?.system?.[0]?.text).toStartWith("You are an agent working in a person's own folders");
    expect(readdirSync(at("files"))).toEqual(["note.txt"]);
    expect(readdirSync(at("home"))).toEqual([]);
    expect(readdirSync(at("tmp"))).toEqual([]);

    const again = spawnOffice(["what did I ask", "--json", "--resume", sessionId]);
    const resumed = framesOf(await new Response(again.stdout).text());
    expect(await again.exited).toBe(0);
    const resumedSession = resumed.find((frame) => frame.type === "session");
    expect(resumedSession?.type === "session" && resumedSession.info.sessionId).toBe(sessionId);
    expect(requests.at(-1)?.messages.length).toBeGreaterThan(5);
  }, 30_000);

  test.skipIf(process.platform === "win32")(
    "SIGINT ends a running turn as aborted and leaves the session to resume",
    async () => {
      const run = spawnOffice(["slow please", "--json"]);
      const reader = run.stdout.getReader();
      const seen = await readUntil(reader, '"tool_start"');
      run.kill("SIGINT");
      await readUntil(reader, '"idle"', seen);
      expect(await run.exited).toBe(130);
      const ended = framesOf(seen.text).find((frame) => frame.type === "turn_end");
      expect(ended).toMatchObject({ stopReason: "aborted" });
    },
    30_000,
  );

  test("an RPC abort stops a running turn", async () => {
    const run = spawnOffice(["--rpc"]);
    const reader = run.stdout.getReader();
    const send = (frame: unknown) => run.stdin.write(`${JSON.stringify(frame)}\n`);
    send({ id: "1", command: { type: "prompt", message: "slow please" } });
    const seen = await readUntil(reader, '"tool_start"');
    send({ id: "2", command: { type: "abort" } });
    await readUntil(reader, '"turn_end"', seen);
    const ended = framesOf(seen.text)
      .map((line) => ("event" in line ? (line as { event: CodeAgentEvent }).event : line))
      .find((frame) => frame.type === "turn_end");
    expect(ended).toMatchObject({ stopReason: "aborted" });
    run.stdin.end();
    expect(await run.exited).toBe(0);
  }, 30_000);
});
