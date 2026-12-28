import { afterEach, describe, expect, test } from "bun:test";
import { authTokenKey, websocketCredentialContract } from "akanjs/common";
import type { WebsocketAdaptor, WsCredentialClaims, WsRevocationHandler, WsRevocationOption } from "akanjs/service";
import { AppWsData } from "./appWsData";
import { WsCredentialRevocation, type WsRoomRecheck } from "./wsCredentialRevocation";

Object.assign(process.env, {
  AKAN_PUBLIC_APP_NAME: "alpha",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_OPERATION_MODE: "local",
});

const jwtOf = (claims: Record<string, unknown>) =>
  `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;

const tracked: Bun.ServerWebSocket<unknown>[] = [];

const socketWith = (headers: Record<string, string> = {}, recheck?: WsRoomRecheck) => {
  const closes: [number, string][] = [];
  const frames: unknown[] = [];
  const data = AppWsData.fromRequest(new Request("http://localhost/api/ws", { headers }));
  const ws = {
    data,
    close: (code: number, reason: string) => closes.push([code, reason]),
    send: (frame: string) => frames.push(JSON.parse(frame)),
  } as unknown as Bun.ServerWebSocket<unknown>;
  WsCredentialRevocation.track(ws, recheck);
  tracked.push(ws);
  return { ws, data, closes, frames };
};

const bearer = (claims: Record<string, unknown>, recheck?: WsRoomRecheck) =>
  socketWith({ authorization: `Bearer ${jwtOf(claims)}` }, recheck);

const otherServers = () => {
  const published: WsCredentialClaims[] = [];
  const rechecked: WsCredentialClaims[] = [];
  let deliver: WsRevocationHandler = () => {};
  const websocket = {
    publishRevocation: (claims: WsCredentialClaims, option?: WsRevocationOption) =>
      (option?.recheck ? rechecked : published).push(claims),
    onRevocation: (handler: WsRevocationHandler) => {
      deliver = handler;
    },
  } as unknown as WebsocketAdaptor;
  WsCredentialRevocation.use(websocket);
  return { published, rechecked, deliver: ((claims, option) => deliver(claims, option)) as WsRevocationHandler };
};

const revoked: [number, string][] = [
  [websocketCredentialContract.expiredCode, websocketCredentialContract.revokedReason],
];

afterEach(() => {
  for (const ws of tracked.splice(0)) WsCredentialRevocation.untrack(ws);
});

describe("WsCredentialRevocation", () => {
  test("closes each socket whose credential carries a revoked value under any named claim, and leaves the rest", () => {
    const { published } = otherServers();
    const revokedSid = bearer({ sid: "s-1" });
    const revokedMe = bearer({ selfSid: "s-2", meSid: "s-1" });
    const cookie = socketWith({ cookie: `${authTokenKey()}=${jwtOf({ sid: "s-1" })}` });
    const otherSession = bearer({ sid: "s-2", selfSid: "s-3" });
    const sameValueOtherClaim = bearer({ sub: "s-1" });
    const anonymous = socketWith();
    const malformed = socketWith({ authorization: "Bearer not-a-jwt" });

    WsCredentialRevocation.revoke({ sid: ["s-1"], selfSid: ["s-1"], meSid: ["s-1"] });

    expect([revokedSid.closes, revokedMe.closes, cookie.closes]).toEqual([revoked, revoked, revoked]);
    expect([otherSession, sameValueOtherClaim, anonymous, malformed].flatMap(({ closes }) => closes)).toEqual([]);
    expect(published).toEqual([{ sid: ["s-1"], selfSid: ["s-1"], meSid: ["s-1"] }]);
  });

  test("means a credential that is no JWT by the SHA-256 of its text, and no other socket by it", () => {
    const { published, deliver } = otherServers();
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const hash = new Bun.CryptoHasher("sha256").update(key).digest("hex");
    const device = socketWith({ authorization: `Bearer ${key}` });
    const sameHashAsKey = socketWith({ authorization: `Bearer ${hash}` });
    const otherDevice = socketWith({ authorization: "Bearer another-key" });
    const person = bearer({ sid: "s-1" });

    WsCredentialRevocation.revoke({ sha256: [hash] });
    expect(device.closes).toEqual(revoked);
    expect(published).toEqual([{ sha256: [hash] }]);

    deliver({ sha256: [hash] });
    expect(device.closes).toEqual([...revoked, ...revoked]);
    WsCredentialRevocation.revoke({ sid: [hash, key], sha256: [key] });
    expect([sameHashAsKey, otherDevice, person].flatMap(({ closes }) => closes)).toEqual([]);
    expect(device.closes).toHaveLength(2);
  });

  test("closes this server's sockets for a revocation another server published, without publishing it again", () => {
    const { published, deliver } = otherServers();
    const holder = bearer({ sid: "s-1" });
    const other = bearer({ sid: "s-2" });

    deliver({ sid: ["s-1"] });

    expect(holder.closes).toEqual(revoked);
    expect(other.closes).toEqual([]);
    expect(published).toEqual([]);
  });

  test("checks the rooms of a crowd 64 sockets at a time, and those of every one", async () => {
    otherServers();
    const looks: (() => void)[] = [];
    const seen = { running: 0, most: 0, done: 0 };
    const look = async () => {
      seen.most = Math.max(seen.most, ++seen.running);
      await new Promise<void>((resolve) => looks.push(resolve));
      seen.running -= 1;
      seen.done += 1;
      return [];
    };
    for (let n = 0; n < 200; n++) bearer({ team: "t-1" }, look);
    WsCredentialRevocation.recheckRooms({ team: ["t-1"] });
    while (looks.length) {
      for (const end of looks.splice(0)) end();
      await Bun.sleep(0);
    }
    expect(seen).toEqual({ running: 0, most: 64, done: 200 });
  });

  test("matches the credential `__auth` swapped in, and leaves a closed socket and an empty revocation alone", () => {
    const { published } = otherServers();
    const renewedAway = bearer({ sid: "s-1" });
    AppWsData.applyCredential(renewedAway.data, jwtOf({ sid: "s-2" }));
    const renewedInto = bearer({ sid: "s-2" });
    AppWsData.applyCredential(renewedInto.data, jwtOf({ sid: "s-1" }));
    const closed = bearer({ sid: "s-1" });
    WsCredentialRevocation.untrack(closed.ws);

    WsCredentialRevocation.revoke({ sid: [] });
    expect(published).toEqual([]);
    WsCredentialRevocation.revoke({ sid: ["s-1"] });

    expect([renewedAway.closes, renewedInto.closes, closed.closes]).toEqual([[], revoked, []]);
  });

  test("checks the rooms of one person again on every server, tells the client what it lost, and closes nothing", async () => {
    const { published, rechecked, deliver } = otherServers();
    const removed = bearer({ self: { id: "u-1" } }, async () => ["team-1"]);
    const allowed = bearer({ self: { id: "u-1" } }, async () => []);
    const failing = bearer({ self: { id: "u-1" } }, async () => await Promise.reject(new Error("away")));
    const other = bearer({ self: { id: "u-2" }, sub: "u-1" }, async () => ["team-1"]);

    WsCredentialRevocation.recheckRooms({ "self.id": [] });
    WsCredentialRevocation.recheckRooms({ "self.id": ["u-1"] });
    await Bun.sleep(1);

    expect(removed.frames).toEqual([{ type: "auth", revokedRooms: ["team-1"] }]);
    expect([allowed, failing, other].flatMap(({ frames }) => frames)).toEqual([]);
    expect([rechecked, published]).toEqual([[{ "self.id": ["u-1"] }], []]);

    deliver({ "self.id": ["u-2"] }, { recheck: true });
    await Bun.sleep(1);
    expect(other.frames).toHaveLength(1);
    expect(rechecked).toHaveLength(1);
    expect([removed, allowed, failing, other].flatMap(({ closes }) => closes)).toEqual([]);
  });
});
