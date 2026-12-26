import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "@akanjs/devkit/test/testHelpers";
import type { CodeAgentEvent } from "../wire";

type Sse = [string, unknown][];

const answer = (text: string, stop: string): Sse => [
  [
    "message_start",
    {
      type: "message_start",
      message: {
        id: "m",
        type: "message",
        role: "assistant",
        model: "stub",
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
  ],
  ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
  ...(text
    ? ([["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }]] as Sse)
    : []),
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  ["message_delta", { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 5 } }],
  ["message_stop", { type: "message_stop" }],
];
const streamOf = (events: Sse) =>
  new Response(events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

const refused = { type: "error", error: { type: "authentication_error", message: "invalid key" } };
const replyTo = (body: string) => {
  if (body.includes("with a wrong key")) return Response.json(refused, { status: 401 });
  if (body.includes("write a book")) return streamOf(answer("Chapter one", "max_tokens"));
  return streamOf(answer(body.includes("say nothing") ? "" : "Hello.", "end_turn"));
};

let server: ReturnType<typeof Bun.serve>;
let base = "";

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), "akan-code-exit-"));
  for (const dir of ["files", "home", "codeHome", "sessions"]) mkdirSync(path.join(base, dir));
  server = Bun.serve({ port: 0, fetch: async (request) => replyTo(await request.text()) });
});

afterAll(() => {
  void server.stop(true);
  TestFolders.removeNow(base);
});

const run = async (prompt: string, ...flags: string[]) => {
  const proc = Bun.spawn(
    [
      process.execPath,
      path.join(import.meta.dir, "office.ts"),
      prompt,
      ...flags,
      "-d",
      path.join(base, "sessions"),
      "-m",
      "anthropic/claude-haiku-5-5",
    ],
    {
      cwd: path.join(base, "files"),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: path.join(base, "home"),
        TMPDIR: base,
        AKAN_CODE_HOME: path.join(base, "codeHome"),
        AKAN_CODE_PROXY_URL: `http://127.0.0.1:${server.port}`,
        AKAN_CODE_PROXY_TOKEN: "stub-token",
        AKAN_CODE_PROXY_PROVIDERS: "anthropic",
        ...(process.platform === "win32"
          ? { ProgramFiles: process.env.ProgramFiles ?? "", SystemRoot: process.env.SystemRoot ?? "" }
          : {}),
      },
    },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
};

describe("the exit code of one run", () => {
  test("is 0 for a finished turn, with the session named once and only what the profile may do on stderr", async () => {
    const { stdout, stderr, code } = await run("say hello");
    expect(stdout).toContain("Hello.");
    expect(stdout.match(/^.*session [\w-]+ · /gm)).toHaveLength(1);
    expect(stderr).toMatch(/^The office profile [^\n]+\n$/);
    expect(code).toBe(0);
  }, 30_000);

  test("is 1 when the model call failed, with the kind and the provider's words on stderr", async () => {
    const { stderr, code } = await run("with a wrong key");
    expect(stderr).toContain("auth");
    expect(stderr).toContain("invalid key");
    expect(code).toBe(1);
  }, 30_000);

  test("is 1 with --json too, whose stdout stays one event per line", async () => {
    const { stdout, stderr, code } = await run("with a wrong key", "--json");
    const events = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as CodeAgentEvent);
    expect(events.find((event) => event.type === "turn_end")).toMatchObject({
      stopReason: "error",
      error: { kind: "auth", status: 401 },
    });
    expect(stderr).toContain("invalid key");
    expect(code).toBe(1);
  }, 30_000);

  test("is 1 when the answer was cut off at the output limit", async () => {
    const { stdout, stderr, code } = await run("write a book");
    expect(stdout).toContain("Chapter one");
    expect(stderr).toContain("cut off");
    expect(code).toBe(1);
  }, 30_000);

  test("stays 0 for an answer with no text, which is said on stderr", async () => {
    const { stderr, code } = await run("say nothing");
    expect(stderr).toContain("no text");
    expect(code).toBe(0);
  }, 30_000);
});
