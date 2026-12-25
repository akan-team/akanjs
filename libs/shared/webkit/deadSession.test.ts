import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

const account = { self: { id: "u1" } as { id: string } | undefined, exp: undefined as number | undefined };
const env = { side: "server", renderMode: "ssr", appName: "shop" };
const moves: string[] = [];
const held = { token: "kept" };
let resetNum = 0;
const refused = () => Promise.reject(new Error("shared.error.noAuthenticationAccount"));

beforeAll(async () => {
  const base = { ...(await import("akanjs/base")) };
  const client = await import("akanjs/client");
  mock.module("akanjs/base", () => ({ ...base, getEnv: () => env }));
  mock.module("akanjs/client", () => ({
    ...client,
    getAccount: () => account,
    getAuthToken: () => held.token,
    resetAuth: ({ sessionEnded }: { sessionEnded?: boolean } = {}) => {
      if (sessionEnded) resetNum += 1;
    },
    router: {
      redirect: (href: string) => {
        moves.push(href);
      },
    },
  }));
});

afterEach(() => {
  account.self = { id: "u1" };
  Object.assign(env, { side: "server", renderMode: "ssr" });
  moves.length = 0;
  resetNum = 0;
});

test("DeadSession.answerOf tells a session the server ended from any other failure", async () => {
  const { DeadSession } = await import("./deadSession");
  expect(await DeadSession.answerOf(Promise.resolve("waiting"), "admitted")).toBe("waiting");
  expect(await DeadSession.answerOf(Promise.reject(new Error("timeout")), "admitted")).toBe("admitted");
  expect(await DeadSession.answerOf<string>(refused(), "admitted")).toBe("dead");
});

test("DeadSession.forgetIfEnded drops an app's kept session only on its server's word that it ended", async () => {
  const { DeadSession } = await import("./deadSession");
  await DeadSession.forgetIfEnded(refused);
  Object.assign(env, { side: "client", renderMode: "csr" });
  await DeadSession.forgetIfEnded(async () => "admitted");
  await DeadSession.forgetIfEnded(async () => await Promise.reject(new Error("timeout")));
  await DeadSession.forgetIfEnded(async () => {
    held.token = "signed in meanwhile";
    await refused();
  });
  expect(resetNum).toBe(0);
  await DeadSession.forgetIfEnded(refused);
  expect(resetNum).toBe(1);
  account.self = undefined;
  await DeadSession.forgetIfEnded(refused);
  expect([resetNum, moves]).toEqual([1, []]);
});

describe("DeadSession.leaveIfEnded", () => {
  test("a session the server ended goes to sign in again, though its cookie is still held, with the page kept", async () => {
    const { DeadSession } = await import("./deadSession");
    await DeadSession.leaveIfEnded(refused, "/profile");
    await DeadSession.leaveIfEnded(refused, "/setting", "/sign");
    expect(moves).toEqual(["/signin?reauth=1&redirect=%2Fprofile", "/sign?reauth=1&redirect=%2Fsetting"]);
    expect(resetNum).toBe(0);
  });

  test("a live session and a server that failed for another reason stay", async () => {
    const { DeadSession } = await import("./deadSession");
    await DeadSession.leaveIfEnded(async () => "u1", "/profile");
    await DeadSession.leaveIfEnded(async () => await Promise.reject(new Error("timeout")), "/profile");
    expect(moves).toEqual([]);
  });

  test("in the app the guard does not wait for the answer, and an ended session drops what it kept", async () => {
    const { DeadSession } = await import("./deadSession");
    env.side = "client";
    let refuse = (_: Error) => undefined as void;
    await DeadSession.leaveIfEnded(
      () =>
        new Promise((_, reject) => {
          refuse = reject;
        }),
      "/profile",
    );
    expect(moves).toEqual([]);
    refuse(new Error("shared.error.noAuthenticationAccount"));
    await Bun.sleep(0);
    expect(moves).toEqual(["/signin?redirect=%2Fprofile"]);
    expect(resetNum).toBe(1);
  });

  test("someone who is not signed in is not asked about", async () => {
    const { DeadSession } = await import("./deadSession");
    account.self = undefined;
    let askedNum = 0;
    await DeadSession.leaveIfEnded(async () => {
      askedNum += 1;
    });
    expect(askedNum).toBe(0);
  });
});
