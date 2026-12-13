import { describe, expect, test } from "bun:test";
import path from "node:path";
import { codeAgentPresets } from "akanjs/common";
import { MailToolPack } from "../tools/MailToolPack";
import { AkanCodeServices } from "./AkanCodeServices";
import { officeSystemPrompt } from "./akanSystemPrompt";
import { CodeAgentEventMapper } from "./CodeAgentEventMapper";
import { CodeAgentGate } from "./CodeAgentGate";
import { codeAgentTurnError } from "./codeAgentTurnError";

const root = "/tmp/akan-office-test/files";
const office = codeAgentPresets.office(root);

const usage = (input: number, output: number, total: number) => ({
  input,
  output,
  cacheRead: 3,
  cacheWrite: 2,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
});
const answer = (fields: object) => ({
  role: "assistant",
  provider: "anthropic",
  model: "claude-haiku-5-5",
  usage: usage(0, 0, 0),
  stopReason: "stop",
  ...fields,
});
const failed = (errorMessage: string) => answer({ stopReason: "error", errorMessage }) as never;

describe("the office profile", () => {
  test("loads nothing of Akan, asks nothing and keeps sessions to itself", () => {
    expect(office.tools.akan).toBe(false);
    expect(office.tools.mcp).toBe("off");
    expect(office.tools.subagent).toBe(false);
    expect(office.approval).toBe("never");
    expect(office.ui.canPrompt).toBe(false);
    expect(office.network.askOutside).toBeUndefined();
    expect(office.session).toEqual({ store: "file", crossSession: false });
    expect(office.context).toEqual({ projectFiles: false, skills: false });
    expect(office.paths.deny).toContain("~/.ssh/**");
  });

  test("offers no peer mail, which only a profile sharing sessions has", () => {
    const mailbox = () => undefined;
    expect(new MailToolPack({ profile: office, mailbox }).names()).toEqual([]);
    expect(new MailToolPack({ profile: codeAgentPresets.local(root), mailbox }).names()).toEqual(
      MailToolPack.toolNames,
    );
  });

  test("a path outside the folder is refused unless it is under an added directory", () => {
    const plain = new CodeAgentGate(office);
    expect(plain.verdict("read", { path: "/srv/shared/report.pdf" }).block).toContain("outside the agent root");
    const widened = new CodeAgentGate({ ...office, paths: { ...office.paths, dirs: ["/srv/shared"] } });
    expect(widened.verdict("read", { path: "/srv/shared/report.pdf" })).toEqual({});
    expect(widened.verdict("write", { path: "notes/today.md" })).toEqual({});
    expect(widened.verdict("read", { path: "/srv/other/x" }).block).toContain(
      `added directories (${path.resolve("/srv/shared")})`,
    );
    expect(widened.verdict("read", { path: "/srv/shared/.env" }).block).toContain("deny list");
  });

  test("its default instructions replace the coding preamble, and a file replaces or follows them", () => {
    const options = (systemPrompt?: { replace?: string; append?: string }) =>
      AkanCodeServices.resourceOptions({
        workspaceRoot: root,
        cwd: root,
        profile: office,
        extensions: [],
        ...(systemPrompt ? { systemPrompt } : {}),
      });
    expect(options()).toMatchObject({ systemPrompt: officeSystemPrompt, appendSystemPrompt: [] });
    expect(options({ replace: "Be the trial agent." })).toMatchObject({
      systemPrompt: "Be the trial agent.",
      appendSystemPrompt: [],
    });
    expect(options({ append: "Answer in Korean." })).toMatchObject({
      systemPrompt: officeSystemPrompt,
      appendSystemPrompt: ["Answer in Korean."],
    });
    const local = AkanCodeServices.resourceOptions({
      workspaceRoot: root,
      cwd: root,
      profile: codeAgentPresets.local(root),
      extensions: [],
    });
    expect("systemPrompt" in local).toBe(false);
    expect(local.appendSystemPrompt[0]).toStartWith("You are the akan coding agent");
  });
});

describe("turn_end", () => {
  const end = (messages: object[], willRetry = false) => {
    const mapper = new CodeAgentEventMapper();
    mapper.map({ type: "agent_start" } as never);
    mapper.map({ type: "agent_end", messages, willRetry } as never);
    return mapper.map({ type: "agent_settled", aborted: false } as never).at(-2);
  };

  test("carries the usage of every model call in the turn and the model that answered last", () => {
    const frame = end([
      { role: "user", content: "hi" },
      answer({ usage: usage(100, 20, 0.01), stopReason: "toolUse" }),
      { role: "toolResult", content: [] },
      answer({ usage: usage(150, 30, 0.02) }),
    ]);
    expect(frame).toMatchObject({
      type: "turn_end",
      stopReason: "done",
      usage: {
        input: 250,
        output: 50,
        cacheRead: 6,
        cacheWrite: 4,
        model: { provider: "anthropic", id: "claude-haiku-5-5" },
      },
    });
    expect(frame?.type === "turn_end" ? frame.usage?.cost : 0).toBeCloseTo(0.03);
    expect(frame && "error" in frame).toBe(false);
  });

  test("a failed model call ends the turn with a typed error", () => {
    expect(
      end([failed('402 {"type":"error","error":{"type":"credit_exhausted","message":"Trial credit used up"}}')]),
    ).toMatchObject({
      stopReason: "error",
      error: { kind: "quota", status: 402, code: "credit_exhausted" },
    });
  });

  test("a turn no model call answered carries no usage", () => {
    expect(end([])).toEqual({ type: "turn_end", turnId: "t1", stopReason: "done" });
  });
});

describe("codeAgentTurnError", () => {
  const kind = (message: string) => codeAgentTurnError(failed(message));

  test("reads the status and the upstream code out of each provider's wording", () => {
    expect(kind('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')).toEqual({
      kind: "auth",
      message: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
      status: 401,
      code: "authentication_error",
    });
    expect(
      kind('OpenAI (429): {"error":{"code":"insufficient_quota","message":"You exceeded your quota"}}'),
    ).toMatchObject({
      kind: "quota",
      status: 429,
      code: "insufficient_quota",
    });
    expect(kind('429: {"error":{"type":"rate_limit_error","message":"slow down"}}')).toMatchObject({
      kind: "rate_limit",
      status: 429,
    });
    expect(kind('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toMatchObject({
      kind: "overloaded",
      status: 529,
    });
    expect(kind("402: Trial credit used up")).toMatchObject({ kind: "quota", status: 402 });
    expect(kind("403 Forbidden")).toMatchObject({ kind: "auth", status: 403 });
  });

  test("tells a dropped connection and an overflowing context from a plain failure", () => {
    expect(kind("Connection error. (cause: connect ECONNREFUSED 127.0.0.1:443)")).toEqual({
      kind: "network",
      message: "Connection error. (cause: connect ECONNREFUSED 127.0.0.1:443)",
    });
    expect(
      kind(
        '400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}',
      ),
    ).toMatchObject({
      kind: "context",
      status: 400,
    });
    expect(kind("500 Internal Server Error")).toMatchObject({ kind: "other", status: 500 });
    expect(kind("")).toEqual({ kind: "other", message: "The model call failed with no message." });
  });
});
