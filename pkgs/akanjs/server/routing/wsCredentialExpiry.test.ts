import { describe, expect, test } from "bun:test";
import { websocketCredentialContract } from "akanjs/common";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { AppWsData } from "./appWsData";
import { WsCredentialExpiry } from "./wsCredentialExpiry";
import { WsCredentialRevocation } from "./wsCredentialRevocation";

Object.assign(process.env, {
  AKAN_PUBLIC_APP_NAME: "alpha",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_OPERATION_MODE: "local",
});

const jwtExpiringIn = (ms: number) =>
  `header.${Buffer.from(JSON.stringify({ exp: (Date.now() + ms) / 1000 })).toString("base64url")}.signature`;

const socketWith = (authorization?: string) => {
  const closes: [number, string][] = [];
  const data = AppWsData.fromRequest(
    new Request("http://localhost/api/ws", { headers: authorization ? { authorization } : {} }),
  );
  const ws = {
    data,
    close: (code: number, reason: string) => closes.push([code, reason]),
  } as unknown as Bun.ServerWebSocket<unknown>;
  return { ws, data, closes };
};

describe("WsCredentialExpiry", () => {
  useFakeClock();

  test("closes a socket when the credential it carries expires, with the code the client renews on", async () => {
    const { ws, closes } = socketWith(`Bearer ${jwtExpiringIn(30_000)}`);
    WsCredentialExpiry.watch(ws);
    await pass(29_000);
    expect(closes).toEqual([]);
    await pass(1_000);
    expect(closes).toEqual([[websocketCredentialContract.expiredCode, websocketCredentialContract.expiredReason]]);
  });

  test("leaves alone a socket with no credential, an expired one, or one that closed first", async () => {
    const anonymous = socketWith();
    const expired = socketWith(`Bearer ${jwtExpiringIn(-1_000)}`);
    const closed = socketWith(`Bearer ${jwtExpiringIn(20_000)}`);
    for (const { ws } of [anonymous, expired, closed]) WsCredentialExpiry.watch(ws);
    WsCredentialExpiry.unwatch(closed.ws);
    await pass(50_000);
    expect([...anonymous.closes, ...expired.closes, ...closed.closes]).toEqual([]);
  });

  test("times the close from the credential `__auth` swapped in, and drops it on a sign-out", async () => {
    const renewed = socketWith(`Bearer ${jwtExpiringIn(20_000)}`);
    WsCredentialExpiry.watch(renewed.ws);
    AppWsData.applyCredential(renewed.data, jwtExpiringIn(60_000));
    WsCredentialExpiry.watch(renewed.ws);

    const signedOut = socketWith(`Bearer ${jwtExpiringIn(20_000)}`);
    WsCredentialExpiry.watch(signedOut.ws);
    AppWsData.applyCredential(signedOut.data, null);
    WsCredentialExpiry.watch(signedOut.ws);

    await pass(50_000);
    expect([...renewed.closes, ...signedOut.closes]).toEqual([]);
    WsCredentialExpiry.unwatch(renewed.ws);
  });

  test("checks the rooms of a credential that never expires again each hour, until the socket closes", async () => {
    const { ws } = socketWith("Bearer opaque-key");
    const checks: unknown[] = [];
    WsCredentialRevocation.track(ws, async (option) => {
      checks.push(option);
      return [];
    });
    WsCredentialExpiry.watch(ws);
    await pass(59 * 60_000);
    expect(checks).toEqual([]);
    await pass(61 * 60_000);
    expect(checks).toEqual([{ failOpen: true }, { failOpen: true }]);
    WsCredentialExpiry.unwatch(ws);
    await pass(120 * 60_000);
    expect(checks).toHaveLength(2);
    WsCredentialRevocation.untrack(ws);
  });
});
