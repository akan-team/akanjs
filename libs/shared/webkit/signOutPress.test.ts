import { beforeAll, expect, mock, test } from "bun:test";

const moves: string[] = [];
const landed = Promise.withResolvers<undefined>();
const refused = Promise.withResolvers<undefined>();
let navigation: Promise<unknown> = Promise.resolve();

beforeAll(async () => {
  const base = { ...(await import("akanjs/base")) };
  const client = await import("akanjs/client");
  mock.module("akanjs/base", () => ({
    ...base,
    getEnv: () => ({ side: "client", renderMode: "csr", appName: "shop" }),
  }));
  mock.module("akanjs/client", () => ({
    ...client,
    getAccount: () => ({}),
    resetAuth: () => undefined,
    router: { redirect: (href: string) => void moves.push(href), navigation: () => navigation },
  }));
});

const settled = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

test("a page left by a sign-out names itself to come back to only when no sign-out was pressed", async () => {
  const { signedIn } = await import("./signedIn");
  const { DeadSession } = await import("./deadSession");
  const { SignOutPress } = await import("./signOutPress");
  const askBoth = () => {
    signedIn({ path: "/setting/account" });
    DeadSession.leave("/setting/account");
    return moves.splice(0);
  };
  const back = "/signin?redirect=%2Fsetting%2Faccount";
  expect(askBoth()).toEqual([back, back]);

  const press = SignOutPress.start();
  expect(askBoth()).toEqual(["/signin", "/signin"]);
  navigation = landed.promise;
  press.moved();
  await settled();
  expect(askBoth(), "on the way to the sign-in page").toEqual(["/signin", "/signin"]);
  landed.resolve(undefined);
  await settled();
  expect(askBoth(), "a page asked for once there").toEqual([back, back]);

  navigation = refused.promise;
  SignOutPress.start().moved();
  refused.reject(new Error("refused"));
  await settled();
  expect(askBoth(), "after a sign-out that did not go through").toEqual([back, back]);
});
