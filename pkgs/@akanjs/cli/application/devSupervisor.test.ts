import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import type { SupervisorOutcome, SupervisorScenario } from "./devSupervisor.fixture";

const makeRoot = tempDirs("akan-dev-supervisor-");
const fixture = path.join(import.meta.dir, "devSupervisor.fixture.ts");

const outcomeOf = async (scenario: SupervisorScenario): Promise<SupervisorOutcome> => {
  const session = Bun.spawn([process.execPath, fixture, scenario], {
    cwd: await makeRoot(),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [text] = await Promise.all([new Response(session.stdout).text(), session.exited]);
  return JSON.parse(text.trim().split("\n").at(-1) ?? "") as SupervisorOutcome;
};

describe("DevSupervisor.restart", () => {
  test("still knows the app after it, and stops it with the session", async () => {
    expect(await outcomeOf("restart")).toMatchObject({ running: { one: 1 }, left: 0 });
  }, 30_000);

  test("starts one server when it is asked for twice", async () => {
    expect(await outcomeOf("restartTwice")).toMatchObject({ running: { one: 1 }, left: 0 });
  }, 30_000);

  test("starts nothing once the session is ending", async () => {
    expect(await outcomeOf("restartThenQuit")).toMatchObject({ left: 0 });
  }, 30_000);

  test("of an app still waiting for its turn does not start it a second time", async () => {
    expect(await outcomeOf("restartQueued")).toMatchObject({ running: { one: 1, two: 1 }, left: 0 });
  }, 30_000);

  test("kills a server that does not stop when asked", async () => {
    expect(await outcomeOf("restartWedged")).toMatchObject({ running: { one: 1 }, left: 0 });
  }, 30_000);
});

describe("DevSupervisor beside a session that runs one of its apps", () => {
  test("leaves that session its log, and moves the finished one of the other app aside", async () => {
    const { logs } = await outcomeOf("oneRunsAlready");
    expect(logs).toEqual(["the last session of one", expect.stringMatching(/^── akan start · two · /)]);
  }, 30_000);

  test("writes the log of that app from the moment it runs it itself", async () => {
    const { running, readyLines } = await outcomeOf("oneIsTakenOver");
    expect(running).toEqual({ one: 1, two: 1 });
    expect(readyLines).toEqual([true, true]);
  }, 30_000);
});

describe("DevSupervisor with a shared app", () => {
  test("takes the URL off the app and says why, once the gateway ended the share", async () => {
    const { shareUrls, notes } = await outcomeOf("shareEnds");
    expect(shareUrls).toEqual(["https://one.tunnel.example", null]);
    expect(notes.at(-1)).toBe(
      "one is no longer shared at https://one.tunnel.example. Tunnel closed by the gateway: expired. `akan tunnel one` shares it again.",
    );
  }, 30_000);
});
