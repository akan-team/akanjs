import { afterEach, describe, expect, test } from "bun:test";
import { Logger } from "akanjs/common";

import { FaultIntake } from "./faultIntake";

const read = { kind: "caught", name: "TypeError", message: "read trim of null", place: "/channel/:channelId" } as const;
const hourMs = 3_600_000;

describe("FaultIntake", () => {
  test("one cause from many pages is one tally, its senders sealed", () => {
    const intake = new FaultIntake();
    for (const sender of ["user:1", "user:2", "user:1"]) intake.note(read, { sender, platform: "ios", build: "b1" });
    const [tally, ...rest] = intake.drain();
    expect(rest).toEqual([]);
    expect(tally).toMatchObject({
      num: 3,
      platforms: ["ios"],
      builds: [{ build: "b1", num: 3 }],
      message: read.message,
    });
    expect(tally?.senders).toHaveLength(2);
    expect(JSON.stringify(tally)).not.toContain("user:");
    expect(intake.drain()).toEqual([]);
  });

  test("the same person is another word on another cause, and the same word after a restart", () => {
    const sealed = () => {
      const intake = new FaultIntake();
      intake.sealWith("a secret of this deployment");
      intake.note(read, { sender: "user:1" });
      intake.note({ ...read, message: "read id of undefined" }, { sender: "user:1" });
      return intake.drain().map(({ senders }) => senders[0]);
    };
    const [one, other] = sealed();
    expect(one).not.toBe(other);
    expect(sealed()).toEqual([one, other]);
  });

  test("a stranger who sends ever new causes, or one without end, gets a small share", () => {
    const intake = new FaultIntake();
    for (let idx = 0; idx < 500; idx += 1)
      intake.note({ ...read, place: `/a/${idx}`, num: 1_000_000 }, { sender: "net:1" }, 0);
    expect(intake.drain()).toHaveLength(FaultIntake.causesPerSender);
    for (let idx = 0; idx < 500; idx += 1) intake.note({ ...read, num: 1_000 }, { sender: "net:2" }, 0);
    expect(intake.drain()[0]?.num).toBe(FaultIntake.numPerSender);
    expect(intake.note({ ...read, place: "/b" }, { sender: "net:1" }, hourMs)).toBe(true);
  });

  test("many strangers together leave room for what the server itself has to say", () => {
    const intake = new FaultIntake();
    for (let idx = 0; idx < 2_000; idx += 1) intake.note({ ...read, place: `/a/${idx}` }, { sender: `net:${idx}` });
    expect(intake.note({ kind: "log", message: "server is down", place: "Cloud" }, {})).toBe(true);
    expect(intake.drain()).toHaveLength(FaultIntake.causesHeld.page + 1);
  });

  test("whatever a sender puts in a field comes out in its known shape or not at all", () => {
    const intake = new FaultIntake();
    const bad = "<img src=x onerror=alert(1)>".repeat(1_000);
    intake.note({ kind: "error", name: bad, message: bad, place: bad, code: bad, num: Number.NaN }, { sender: bad });
    expect(intake.note({ kind: "circle", message: bad }, { sender: bad })).toBe(false);
    const [tally] = intake.drain();
    expect(tally).toMatchObject({ name: "Error", message: "", place: "", frames: [], num: 1 });
    for (let idx = 0; idx < 30; idx++)
      intake.note({ kind: "error" }, { sender: "user:1", platform: `p${idx}`, build: idx ? `b${idx}` : bad });
    intake.note({ kind: "error" }, { sender: "user:1", platform: bad });
    const [{ platforms, builds } = { platforms: [], builds: [] }] = intake.drain();
    expect(platforms).toEqual(Array.from({ length: FaultIntake.platformsHeld }, (_, idx) => `p${idx}`));
    expect(builds.map(({ build }) => build)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
  });

  test("a circle and a missing chunk are one cause wherever they were met", () => {
    const intake = new FaultIntake();
    for (const place of ["/orgs", "/waiting"]) {
      intake.note({ kind: "circle", message: "/api/user/admissionOfSelf", place }, { sender: "user:1" });
      intake.note({ kind: "chunk", message: "status 404", place }, { sender: "user:1" });
    }
    expect(intake.drain().map(({ message, num }) => [message, num])).toEqual([
      ["/api/user/admissionOfSelf", 2],
      ["status 404", 2],
    ]);
  });
});

describe("FaultIntake on a server", () => {
  let stop = () => {};
  afterEach(() => stop());

  test("an ERROR line is kept by who wrote it and where, without the names in it", () => {
    const intake = new FaultIntake();
    stop = intake.listen(["Quiet"], () => "b1");
    const logger = new Logger("TeamStageService");
    const sendOffer = (team: string) => {
      logger.error(`org ${team}: the plus offer mail was not sent`);
      return team;
    };
    sendOffer("acme");
    sendOffer("hooli");
    logger.warn("a warning is no fault");
    new Logger("Quiet").error("nor is a line of a logger left out");
    Logger.emit({ level: "error", name: "App", message: "Error query-a: x", attrs: { status: 500 } });
    logger.error("Unhandled rejection: Error: x");
    const [tally, ...rest] = intake.drain();
    expect(rest).toEqual([]);
    expect(tally).toMatchObject({ kind: "log", place: "TeamStageService", num: 2, builds: [{ build: "b1", num: 2 }] });
    expect(tally?.message).toBe("… the … mail was not sent");
    expect(tally?.frames[0]).toStartWith("sendOffer faultIntake.test.ts:");
  });

  test("a page refused because its session ended is no fault, a refusal for a role is one", () => {
    const intake = new FaultIntake();
    const context = { traceId: null, routeId: "/:lang/channel", digest: "1", accountId: null, endpoint: null };
    const signedOut = "shared.error.noAuthenticationAccount";
    expect(intake.noteError(new Error(signedOut), { ...context, source: "render" })).toBe(false);
    expect(intake.note({ kind: "rejection", message: signedOut }, { sender: "user:1" })).toBe(false);
    const forRole = new Error("shared.error.noAuthenticationWithRoles");
    expect(intake.noteError(forRole, { ...context, source: "render" })).toBe(true);
    expect(intake.drain()).toHaveLength(1);
  });

  test("a failed call is kept by its endpoint and function, with the caller sealed", () => {
    const intake = new FaultIntake();
    const context = { traceId: null, routeId: null, digest: null, accountId: "65a1", endpoint: "mutation:sendLine" };
    intake.noteError(new TypeError("null is not an object (evaluating 'brief.trim')"), {
      ...context,
      source: "server",
    });
    intake.noteError(new Error("x"), { ...context, source: "client" });
    const [tally, ...rest] = intake.drain();
    expect(rest).toEqual([]);
    expect(tally).toMatchObject({
      kind: "call",
      name: "TypeError",
      message: "read trim of null",
      platforms: ["server"],
    });
    expect(tally?.place).toBe("mutation:sendLine");
    expect(tally?.senders).toHaveLength(1);
  });
});
