import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import type { WsClientOptions } from "akanjs/fetch";

const configured: WsClientOptions[] = [];
const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
let SocketCredential: typeof import("./socketCredential").SocketCredential;

beforeAll(async () => {
  mock.module("@libs/shared/client", () => ({
    fetch: { ws: { configure: (options: WsClientOptions) => configured.push(options) } },
  }));
  ({ SocketCredential } = await import("./socketCredential"));
});

afterAll(() => {
  warn.mockRestore();
});

test("a socket closed at its credential's end has every session of the page renewed before it opens again", async () => {
  const renewed: string[] = [];
  const unmountAdmin = SocketCredential.mount("admin", async () => void renewed.push("admin"));
  const unmountUser = SocketCredential.mount("user", async () => {
    await Bun.sleep(1);
    renewed.push("user");
  });
  expect(configured).toHaveLength(1);
  await configured[0]?.onCredentialExpired?.();
  expect(renewed).toEqual(["user", "admin"]);

  unmountUser();
  await configured[0]?.onCredentialExpired?.();
  expect(renewed).toEqual(["user", "admin", "admin"]);
  unmountAdmin();
});

test("a session that cannot be renewed does not keep the other's from it", async () => {
  const renewed: string[] = [];
  const unmounts = [
    SocketCredential.mount("user", async () => {
      throw new Error("unreachable");
    }),
    SocketCredential.mount("admin", () => void renewed.push("admin")),
  ];
  await configured[0]?.onCredentialExpired?.();
  expect(renewed).toEqual(["admin"]);
  expect(warn).toHaveBeenCalledTimes(1);
  for (const unmount of unmounts) unmount();
});
